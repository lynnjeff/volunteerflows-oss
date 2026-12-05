#!/usr/bin/env python3
"""Local Auth probe for VolunteerFlows email-code and Google-gate paths.

Talks only to a local `supabase start`. Fake data. Never prints keys, tokens, or codes.
Do not point this at a hosted project. Do not commit its output.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
WORK = HERE / ".work"


def prepare_harness() -> None:
    """Copy the current src/ sign-in code into .work/ with Node-runnable imports."""
    if WORK.exists():
        shutil.rmtree(WORK)
    (WORK / "lib" / "supabase").mkdir(parents=True)
    (WORK / "actions").mkdir()
    src = ROOT / "src"
    copies = {
        src / "lib" / "invite-gate.ts": WORK / "lib" / "invite-gate.ts",
        src / "lib" / "signin-code.ts": WORK / "lib" / "signin-code.ts",
        src / "lib" / "safe-next.ts": WORK / "lib" / "safe-next.ts",
        src / "lib" / "self-serve.ts": WORK / "lib" / "self-serve.ts",
        src / "lib" / "supabase" / "admin.ts": WORK / "lib" / "supabase" / "admin.ts",
        src / "app" / "actions" / "signin-code.ts": WORK / "actions" / "signin-code.ts",
    }
    aliases = {
        WORK / "actions" / "signin-code.ts": {
            "@/lib/supabase/admin": "../lib/supabase/admin.ts",
            "@/lib/invite-gate": "../lib/invite-gate.ts",
            "@/lib/signin-code": "../lib/signin-code.ts",
        },
        WORK / "lib" / "invite-gate.ts": {
            "@/lib/supabase/admin": "./supabase/admin.ts",
            "@/lib/signin-code": "./signin-code.ts",
            "@/lib/self-serve": "./self-serve.ts",
            "@/lib/safe-next": "./safe-next.ts",
        },
        WORK / "lib" / "signin-code.ts": {
            "@/lib/safe-next": "./safe-next.ts",
        },
    }
    for src_path, dest in copies.items():
        text = src_path.read_text().replace('import "server-only";\n', "")
        for alias, rel in aliases.get(dest, {}).items():
            text = text.replace(f'from "{alias}"', f'from "{rel}"')
        dest.write_text(text)
    leftover = []
    for f in WORK.rglob("*.ts"):
        body = f.read_text()
        if '"@/' in body or "from '@/'" in body or 'import "server-only"' in body:
            leftover.append(str(f.relative_to(WORK)))
    if leftover:
        sys.exit("prepare_harness: unresolved imports in " + ", ".join(leftover))
    shutil.copy(HERE / "run.ts", WORK / "run.ts")
    # Use the repo's node_modules (includes @supabase/supabase-js).
    nm = ROOT / "node_modules"
    if not nm.is_dir():
        sys.exit("prepare_harness: run npm ci in the repo root first")
    (WORK / "node_modules").symlink_to(nm)
    (WORK / "package.json").write_text('{"type":"module"}\n')


def supabase_status() -> dict:
    workdir = os.environ.get("SUPABASE_WORKDIR", str(ROOT))
    raw = subprocess.check_output(
        ["supabase", "status", "-o", "json", "--workdir", workdir],
        stderr=subprocess.DEVNULL,
    )
    st = json.loads(raw)
    needed = ("API_URL", "ANON_KEY", "SERVICE_ROLE_KEY", "MAILPIT_URL", "DB_URL")
    missing = [k for k in needed if not st.get(k)]
    if missing:
        sys.exit("supabase status missing " + ", ".join(missing) + "; is the local stack running?")
    # Refuse anything that does not look like a local stack.
    def is_local(url: str) -> bool:
        return "127.0.0.1" in url or "localhost" in url
    if not is_local(st["API_URL"]):
        sys.exit("refusing to run against a non-local API_URL")
    if not is_local(st["DB_URL"]):
        sys.exit("refusing to run against a non-local DB_URL")
    return st


prepare_harness()
ST = supabase_status()
API, ANON, SRV, MP, DB = ST["API_URL"], ST["ANON_KEY"], ST["SERVICE_ROLE_KEY"], ST["MAILPIT_URL"], ST["DB_URL"]
RES: list[bool] = []


def req(method, path, body=None, key=ANON, bearer=None):
    h = {"apikey": key, "Content-Type": "application/json", "Authorization": "Bearer " + (bearer or key)}
    r = urllib.request.Request(
        API + path,
        data=json.dumps(body).encode() if body is not None else None,
        headers=h,
        method=method,
    )
    try:
        with urllib.request.urlopen(r) as resp:
            return resp.status, json.loads(resp.read() or b"{}")
    except urllib.error.HTTPError as e:
        t = e.read()
        try:
            return e.code, json.loads(t)
        except Exception:
            return e.code, {"raw": t[:200].decode(errors="replace")}


def sql(q: str) -> str:
    r = subprocess.run(["psql", DB, "-At", "-c", q], capture_output=True, text=True)
    if r.returncode:
        print("SQL ERR", r.stderr.strip()[:200])
    return r.stdout.strip()


def mails(to: str):
    with urllib.request.urlopen(MP + "/api/v1/search?query=" + urllib.parse.quote("to:" + to)) as r:
        return json.loads(r.read())["messages"]


def code(to: str):
    m = mails(to)
    if not m:
        return None
    with urllib.request.urlopen(MP + "/api/v1/message/" + m[0]["ID"]) as r:
        d = json.loads(r.read())
    x = re.search(r"\b(\d{6})\b", d.get("HTML", "") + d.get("Text", ""))
    return x.group(1) if x else None


def wait_for_code(to: str, max_seconds: float = 30) -> str | None:
    """Poll Mailpit until a 6-digit code arrives (or time out)."""
    deadline = time.time() + max_seconds
    while time.time() < deadline:
        c = code(to)
        if c:
            return c
        time.sleep(0.4)
    return None


def act(email, opts=None, env=None, key=True, parallel=1):
    e = dict(os.environ, NEXT_PUBLIC_SUPABASE_URL=API, NEXT_PUBLIC_SUPABASE_ANON_KEY=ANON)
    if key:
        e["SUPABASE_SERVICE_ROLE_KEY"] = SRV
    else:
        e.pop("SUPABASE_SERVICE_ROLE_KEY", None)
    e.pop("SELF_SERVE_SIGNUP_ENABLED", None)
    if env:
        e.update(env)
    payload = json.dumps({"fn": "action", "email": email, "opts": opts or {}, "parallel": parallel})
    r = subprocess.run(
        ["node", "--no-warnings", "--experimental-strip-types", "run.ts", payload],
        cwd=WORK,
        env=e,
        capture_output=True,
        text=True,
    )
    logs = [l for l in r.stderr.splitlines() if "requestSignInCode" in l or "clearInvite" in l or "firstTime" in l]
    return r.stdout.strip(), logs


def gate(uid, nxt="/dashboard", fn="gate", env=None):
    e = dict(os.environ, NEXT_PUBLIC_SUPABASE_URL=API, NEXT_PUBLIC_SUPABASE_ANON_KEY=ANON, SUPABASE_SERVICE_ROLE_KEY=SRV)
    e.pop("SELF_SERVE_SIGNUP_ENABLED", None)
    if env:
        e.update(env)
    payload = json.dumps({"fn": fn, "id": uid, "next": nxt})
    r = subprocess.run(
        ["node", "--no-warnings", "--experimental-strip-types", "run.ts", payload],
        cwd=WORK,
        env=e,
        capture_output=True,
        text=True,
    )
    logs = [l for l in r.stderr.splitlines() if "deleteFresh" in l or "hasSchool" in l or "clearInvite" in l or "firstTime" in l]
    return r.stdout.strip(), logs


def check(name, ok, detail=""):
    RES.append(bool(ok))
    print(("PASS " if ok else "FAIL ") + name + (("  | " + str(detail)) if detail != "" else ""))


def verify(email, c):
    return req("POST", "/auth/v1/verify", {"email": email, "token": c, "type": "email"})


def mk_user(email, confirmed=True):
    s, b = req("POST", "/auth/v1/admin/users", {"email": email, "email_confirm": confirmed}, key=SRV)
    return b["id"]


def userrow(email):
    return sql(
        f"select id, coalesce(banned_until::text,'-'), coalesce(raw_app_meta_data->>'vf_invite_refused','-') "
        f"from auth.users where lower(email)=lower('{email}')"
    )


def invite(email, status="invited"):
    sql(
        f"insert into public.family_email_invites(org_id,family_id,email,status) "
        f"values ('{ORG}','{FAM}','{email}','{status}')"
    )


def ban(uid, flag):
    body = {"ban_duration": "876000h"}
    if flag:
        body["app_metadata"] = {"vf_invite_refused": True}
    return req("PUT", f"/auth/v1/admin/users/{uid}", body, key=SRV)[0]


def google_only(uid):
    sql(f"delete from auth.identities where user_id='{uid}'")
    sql(
        f"insert into auth.identities(provider_id,user_id,identity_data,provider,last_sign_in_at,created_at,updated_at) "
        f"select 'g-{uid}','{uid}',jsonb_build_object('sub','g-{uid}','email',email,'email_verified',true),"
        f"'google',now(),now(),now() from auth.users where id='{uid}'"
    )


def profile(uid, email):
    # Plain parent, not admin, so a broken "never delete a school profile" guard would actually delete the row.
    out = subprocess.run(
        [
            "psql",
            DB,
            "-At",
            "-c",
            "select set_config('vf.joining_family','1',false); "
            "insert into public.app_users(org_id,auth_user_id,email,full_name,role,registration_complete) "
            f"values ('{ORG}','{uid}','{email}','Real Parent','parent',true)",
        ],
        capture_output=True,
        text=True,
    )
    if out.returncode:
        print("profile ERR", out.stderr.strip()[:200])


def nprofile(uid):
    return sql(f"select count(*) from public.app_users where auth_user_id='{uid}'")


def exists(uid):
    return sql(f"select count(*) from auth.users where id='{uid}'")


ts = str(int(time.time()))


def wait_for_mail_ready(max_seconds: int = 90) -> None:
    """Right after `supabase start`, Auth cannot yet fetch the email templates (the template server is not up),
    so Auth falls back to its default link email, which has no 6-digit code. Send throwaway codes until one has a code."""
    deadline = time.time() + max_seconds
    n = 0
    while time.time() < deadline:
        n += 1
        addr = f"warmup{n}-{ts}@example.test"
        mk_user(addr)
        req("POST", "/auth/v1/otp", {"email": addr, "create_user": False})
        time.sleep(2)
        if code(addr) is not None:  # a 6-digit code, not Auth's default link email
            return
    sys.exit("mail is not being delivered by the local stack; is it fully started?")


wait_for_mail_ready()
ORG = sql(f"insert into public.organizations(name,slug) values ('Test School','ts-{ts}') returning id").split()[0]
FAM = sql(f"insert into public.families(org_id,name) values ('{ORG}','Fam') returning id").split()[0]


def gug(prefix, created_min_ago=0, with_profile=False, email_identity=False):
    email = f"{prefix}-{ts}@example.test"
    uid = mk_user(email)
    if not email_identity:
        google_only(uid)
    if created_min_ago:
        sql(f"update auth.users set created_at=now()-interval '{created_min_ago} minutes' where id='{uid}'")
    if with_profile:
        profile(uid, email)
    return email, uid


print("=== M-1: email-code user claims an imported-family invite (034)")
E = f"m1-{ts}@example.test"
invite(E)
r = act(E)
check("M-1 action ok for imported invite", r[0] == '{"ok":true}', r)
time.sleep(1)
c = code(E)
check("M-1 code mailed", c is not None)
s, b = verify(E, c)
check("M-1 verify type=email 200", s == 200, s)
tok = b.get("access_token")
s, b = req("POST", "/rest/v1/rpc/claim_email_invites", {}, bearer=tok)
check("M-1 claim returns claimed=1", s == 200 and b.get("claimed") == 1, (s, {k: (v if k != "org_id" else bool(v)) for k, v in b.items()}))
check("M-1 invite status claimed", sql(f"select status from public.family_email_invites where email='{E}'") == "claimed")
check(
    "M-1 app_users + family_members created",
    sql(f"select count(*) from public.app_users a join public.family_members m on m.user_id=a.id where a.email='{E}'") == "1",
)
s, b = req("POST", "/rest/v1/rpc/claim_email_invites", {}, bearer=tok)
check("M-1 replay claims 0", b.get("claimed") == 0, b)
E2 = f"m1other-{ts}@example.test"
mk_user(E2)
s, _ = req("POST", "/auth/v1/otp", {"email": E2, "create_user": False})
time.sleep(1)
c2 = code(E2)
s, b = verify(E2, c2)
t2 = b.get("access_token")
s, b = req("POST", "/rest/v1/rpc/claim_email_invites", {}, bearer=t2)
check("M-1 other user claims 0", b.get("claimed") == 0, b)

print("=== M-2: leftover-ban lockout")
E = f"m2a-{ts}@example.test"
uid = mk_user(E)
ban(uid, True)
invite(E)
r = act(E)
check("M-2a action ok", r[0] == '{"ok":true}', r)
check("M-2a unbanned + flag cleared", userrow(E).split("|")[1:] == ["-", "false"], userrow(E))
time.sleep(1)
c = code(E)
s, b = verify(E, c)
check("M-2a verify returns 200 after unban", s == 200, s)
E = f"m2b-{ts}@example.test"
uid = mk_user(E)
ban(uid, True)
r = act(E)
check("M-2b uninvited flagged stays banned", userrow(E).split("|")[1] != "-" and userrow(E).split("|")[2] == "true", userrow(E))
E = f"m2c-{ts}@example.test"
uid = mk_user(E)
ban(uid, False)
invite(E)
r = act(E)
check("M-2c operator ban NOT lifted even when invited", userrow(E).split("|")[1] != "-" and userrow(E).split("|")[2] == "-", userrow(E))
time.sleep(1)
c = code(E)
s, b = verify(E, c) if c else (0, {})
check("M-2c verify 403 user_banned", s == 403, s)
E = f"m2d-{ts}@example.test"
uid = mk_user(E)
ban(uid, True)
invite(E, "revoked")
r = act(E)
check("M-2d revoked invite stays banned", userrow(E).split("|")[1] != "-" and userrow(E).split("|")[2] == "true", userrow(E))
E = f"m2e-{ts}@example.test"
uid = mk_user(E)
ban(uid, True)
r = act(E, {"nextPath": "/start"})
check("M-2e /start with self-serve OFF stays banned", userrow(E).split("|")[2] == "true", userrow(E))
r = act(E, {"nextPath": "/start"}, env={"SELF_SERVE_SIGNUP_ENABLED": "true"})
check("M-2e /start with self-serve ON unbans (by design)", userrow(E).split("|")[1:] == ["-", "false"], userrow(E))
E = f"m2f-{ts}@example.test"
uid = mk_user(E)
ban(uid, True)
invite(E)
r = act("  " + E.upper() + " ")
check("M-2f uppercase+padded email unbans", userrow(E).split("|")[1:] == ["-", "false"], userrow(E))
E = f"m2g-{ts}@example.test"
invite(E)
r = act(E)
time.sleep(1)
check("M-2g invited new user created + code mailed", exists(userrow(E).split("|")[0]) == "1" and code(E) is not None, r)
E = f"m2h-{ts}@example.test"
r = act(E)
time.sleep(1)
check("M-2h uninvited unknown: ok, no user, no mail", r[0] == '{"ok":true}' and userrow(E) == "" and not mails(E), r)
tokv = hashlib.sha256(os.urandom(16)).hexdigest()[:32]
sql(f"insert into public.invites(org_id,token_hash) values ('{ORG}','{hashlib.sha256(tokv.encode()).hexdigest()}')")
E = f"m2i-{ts}@example.test"
r = act(E, {"nextPath": f"/invite/{tokv}"})
check("M-2i school token creates user", userrow(E) != "", r)
fc = sql(f"select invite_code from public.families where id='{FAM}'")
E = f"m2j-{ts}@example.test"
r = act(E, {"familyCode": fc})
check("M-2j family code creates user", userrow(E) != "", r)

print("=== S-3 / N-3: real failures and missing service key")
E = f"s3a-{ts}@example.test"
invite(E)
r = act(E, env={"NEXT_PUBLIC_SUPABASE_URL": "http://127.0.0.1:1"})
check("S-3 Auth down -> {ok:false,error:send}", r[0] == '{"ok":false,"error":"send"}', r)
E = f"s3b-{ts}@example.test"
invite(E)
r = act(E, key=False)
check("N-3 invited first-timer, no service key -> send (not a false check-your-email)", r[0] == '{"ok":false,"error":"send"}', r)
check("N-3 no user created and no mail", userrow(E) == "" and not mails(E), userrow(E))
E = f"s3c-{ts}@example.test"
mk_user(E)
r = act(E, key=False)
time.sleep(1)
check("S-3 existing user works without service key", r[0] == '{"ok":true}' and code(E) is not None, r)

print("=== N-1: parallel Send for a new invitee")
E = f"n1-{ts}@example.test"
invite(E)
r = act(E, parallel=3)
try:
    results = json.loads(r[0])
except Exception:
    results = None
check("N-1 all three parallel sends return ok", isinstance(results, list) and results == [{"ok": True}] * 3, r[0][:200])
time.sleep(1)
check("N-1 one Auth user and one email", sql(f"select count(*) from auth.users where email='{E}'") == "1" and len(mails(E)) == 1, (sql(f"select count(*) from auth.users where email='{E}'"), len(mails(E))))

print("=== M-3: Google 'new user' decided from the database")
E, uid = gug("m3a", with_profile=True)
check("M-3a precondition has profile", nprofile(uid) == "1")
r = gate(uid)
check("M-3a existing profile user (parent): ok, NOT deleted, profile intact", r[0] == '"ok"' and exists(uid) == "1" and nprofile(uid) == "1", (r[0], exists(uid), nprofile(uid)))
E, uid = gug("m3b", created_min_ago=600, with_profile=True)
r = gate(uid)
check("M-3b old profile user untouched", r[0] == '"ok"' and exists(uid) == "1" and nprofile(uid) == "1", r[0])
E, uid = gug("m3c")
r = gate(uid)
check("M-3c new uninvited: refuse + deleted", r[0] == '"refuse"' and exists(uid) == "0", (r[0], exists(uid)))
E, uid = gug("m3d", created_min_ago=30)
r = gate(uid)
check("M-3d new uninvited, created 30 min ago: still refused+deleted (no clock bypass)", r[0] == '"refuse"' and exists(uid) == "0", (r[0], exists(uid)))
E = f"m3e-{ts}@example.test"
invite(E)
uid = mk_user(E)
google_only(uid)
r = gate(uid)
check("M-3e new but invited: ok, kept", r[0] == '"ok"' and exists(uid) == "1", r[0])
E, uid = gug("m3f", email_identity=True)
r = gate(uid)
check("M-3f email-identity user without profile: ok, kept", r[0] == '"ok"' and exists(uid) == "1", r[0])
E, uid = gug("m3g")
r = gate(uid, fn="gate_nokey")
check("M-3g Google-only, no key: refuse, nobody deleted", r[0] == '"refuse"' and exists(uid) == "1", (r[0], exists(uid)))
E, uid = gug("n2e", email_identity=True)
r = gate(uid, fn="gate_nokey")
check("N-2 email-identity user, no key: ok, kept", r[0] == '"ok"' and exists(uid) == "1", (r[0], exists(uid)))
E, uid = gug("n2p", with_profile=True)
r = gate(uid, fn="gate_nokey")
check("N-2 Google-only parent, no key: refuse, profile intact", r[0] == '"refuse"' and exists(uid) == "1" and nprofile(uid) == "1", (r[0], exists(uid), nprofile(uid)))
sql("create table if not exists public.zz_block_delete(uid uuid references auth.users(id))")
E, uid = gug("m3h")
sql(f"insert into public.zz_block_delete values ('{uid}')")
r = gate(uid)
row = userrow(E)
check("M-3h delete fails -> banned + flagged, refused", r[0] == '"refuse"' and exists(uid) == "1" and row.split("|")[1] != "-" and row.split("|")[2] == "true", r[0])
invite(E)
r = act(E)
check("M-3h later invite lifts the ban (email-code path)", userrow(E).split("|")[1:] == ["-", "false"], userrow(E))
time.sleep(1)
c = code(E)
s, b = verify(E, c)
check("M-3h can sign in with the code afterwards", s == 200, s)
E, uid = gug("m3i")
sql(f"insert into public.zz_block_delete values ('{uid}')")
gate(uid)
invite(E)
sql(f"update auth.users set banned_until=null where id='{uid}'")
r = gate(uid)
check("M-3i flagged + now invited via callback: ok and flag cleared", r[0] == '"ok"' and userrow(E).split("|")[2] == "false", (r[0], userrow(E).split("|")[2]))

print("=== O-1: invite-check RPC error (must refuse, must not delete)")
# If someone removes `if (allowed === null) return "refuse"` from gateGoogleSignIn, a brand-new
# Google user is treated as uninvited when the RPC fails, and is deleted. This row must fail then.
try:
    sql("revoke execute on function public.email_code_signup_allowed(text, text, text) from service_role")
    E, uid = gug("o1g")
    r = gate(uid)
    check("O-1 Google new user, RPC error: refuse and Auth user kept", r[0] == '"refuse"' and exists(uid) == "1", (r[0], exists(uid)))
    E = f"o1a-{ts}@example.test"
    invite(E)
    r = act(E)
    check(
        "O-1 invited first-timer, RPC error: send, no user created",
        r[0] == '{"ok":false,"error":"send"}' and userrow(E) == "",
        r[0],
    )
finally:
    sql("grant execute on function public.email_code_signup_allowed(text, text, text) to service_role")

print("=== SA-VF-1: self-service email change is refused")
E_atk = f"savf1a-{ts}@example.test"
E_vic = f"savf1v-{ts}@example.test"
invite(E_vic)
uid = mk_user(E_atk)
req("POST", "/auth/v1/otp", {"email": E_atk, "create_user": False})
c = wait_for_code(E_atk)
s, b = verify(E_atk, c)
tok = b.get("access_token")
check("SA-VF-1 attacker sign-in returned 200", s == 200 and bool(tok), s)
s, b = req("PUT", "/auth/v1/user", {"email": E_vic}, bearer=tok)
check("SA-VF-1 PUT /user email is refused", s >= 400, s)
raw = json.dumps(b).lower() if isinstance(b, dict) else str(b).lower()
check("SA-VF-1 refusal is VF_NO_EMAIL_CHANGE", "vf_no_email_change" in raw or "email change" in raw, s)
check("SA-VF-1 attacker email unchanged", sql(f"select email from auth.users where id='{uid}'") == E_atk)
check("SA-VF-1 no pending email_change", sql(f"select coalesce(email_change,'') from auth.users where id='{uid}'") == "")
s, claim = req("POST", "/rest/v1/rpc/claim_email_invites", {}, bearer=tok)
check("SA-VF-1 claim returns 0", (claim or {}).get("claimed", 0) == 0, claim)
check("SA-VF-1 invite still invited", sql(f"select status from public.family_email_invites where email='{E_vic}'") == "invited")
# Auth may still send the change-email notice to the current and the new address. That notice has no code and no link.
# A mail outage (no message) is not recorded as a pass: the sign-in 200 and VF refusal above already prove the trigger ran.
def notice_text(addr):
    items = mails(addr)
    if not items:
        return None
    with urllib.request.urlopen(MP + "/api/v1/message/" + items[0]["ID"]) as r:
        body = json.loads(r.read())
    return (body.get("HTML", "") or "") + (body.get("Text", "") or "") + (body.get("Subject", "") or "")

deadline = time.time() + 8
while time.time() < deadline and not (mails(E_vic) and mails(E_atk)):
    time.sleep(0.3)

def check_notice(addr, label):
    text = notice_text(addr)
    if not text:
        check(f"SA-VF-1 {label} notice was mailed", False, "no mail within 8s")
        return
    check(f"SA-VF-1 {label} notice has no code or link", "{{ .Token }}" not in text and "http" not in text.lower() and not re.search(r"\b\d{6}\b", text), "unexpected token or link")
    check(f"SA-VF-1 {label} notice says the email was not changed", "was not changed" in text.lower() or "nothing was changed" in text.lower(), "wording")

check_notice(E_vic, "new-address")
check_notice(E_atk, "current-address")

print("=== 036 admin email change still works")
E_adm = f"admchg-{ts}@example.test"
E_new = f"admnew-{ts}@example.test"
uid_adm = mk_user(E_adm)
s, b = req("PUT", f"/auth/v1/admin/users/{uid_adm}", {"email": E_new, "email_confirm": True}, key=SRV)
check("036 admin PUT email returns 200", s == 200, s)
check("036 admin email actually changed", sql(f"select email from auth.users where id='{uid_adm}'") == E_new)

print("=== O-1: 032 is re-runnable; 035/036 privileges")
def rerun(name):
    mig = (ROOT / "supabase" / "migrations" / name).read_text()
    p = subprocess.run(["psql", DB, "-v", "ON_ERROR_STOP=1", "-q"], input=mig, capture_output=True, text=True)
    check(f"{name} re-run no error", p.returncode == 0, p.stderr.strip()[:200])

rerun("032_email_code_no_passwords.sql")
rerun("034_claim_invites_email_code.sql")
rerun("035_invite_refused_lookup.sql")
rerun("036_no_self_email_change.sql")
rerun("037_unconfirmed_leftover_lookup.sql")
s, b = req("POST", "/rest/v1/rpc/invite_refused_user_id", {"p_email": "x@y.z"}, key=ANON)
check("035 anon cannot call lookup", s in (401, 403), s)
s, b = req("POST", "/rest/v1/rpc/unconfirmed_user_id", {"p_email": "x@y.z"}, key=ANON)
check("037 anon cannot call lookup", s in (401, 403), s)

print("=== signup off: Auth setting, direct routes are refused, leftovers still work")
s, b = req("GET", "/auth/v1/settings")
check("signup-off: Auth disable_signup is on", (b or {}).get("disable_signup") is True, b)
E_dir = f"dir-{ts}@example.test"
s, b = req("POST", "/auth/v1/signup", {"email": E_dir, "password": "Xx12345678!x"})
check("signup-off: /signup refused", s == 422 and (b or {}).get("error_code") == "signup_disabled", s)
s, b = req("POST", "/auth/v1/otp", {"email": E_dir, "create_user": True})
check("signup-off: /otp create_user refused", s == 422, s)
s, b = req("POST", "/auth/v1/magiclink", {"email": E_dir})
check("signup-off: /magiclink refused", s == 422, s)
check("signup-off: nothing created, no mail", userrow(E_dir) == "" and not mails(E_dir))
E_left = f"leftover-{ts}@example.test"
uid_left = mk_user(E_left, confirmed=False)
s, b = req("POST", "/auth/v1/otp", {"email": E_left, "create_user": False})
check("037: Auth itself refuses a code to an unconfirmed leftover", s == 422, s)
r = act(E_left)
check("037: uninvited leftover stays unconfirmed, no mail", sql(f"select email_confirmed_at is null from auth.users where id='{uid_left}'") == "t" and not mails(E_left), r)
invite(E_left)
r = act(E_left)
c = wait_for_code(E_left)
check("037: invited leftover is confirmed and gets a code", bool(c) and sql(f"select email_confirmed_at is not null from auth.users where id='{uid_left}'") == "t", r)
s, b = verify(E_left, c)
check("037: invited leftover signs in with the code", s == 200, s)

print(f"\nSUMMARY: {sum(RES)}/{len(RES)} passed")
sys.exit(0 if all(RES) else 1)
