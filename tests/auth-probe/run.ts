import { requestSignInCodeAction } from "./actions/signin-code.ts";
import * as gate from "./lib/invite-gate.ts";
import { createAdminClient } from "./lib/supabase/admin.ts";

const a = JSON.parse(process.argv[2]);

if (a.fn === "action") {
  const n = a.parallel ?? 1;
  if (n <= 1) {
    console.log(JSON.stringify(await requestSignInCodeAction(a.email, a.opts)));
  } else {
    console.log(
      JSON.stringify(
        await Promise.all(Array.from({ length: n }, () => requestSignInCodeAction(a.email, a.opts))),
      ),
    );
  }
} else if (a.fn === "gate") {
  const { data } = await createAdminClient()!.auth.admin.getUserById(a.id);
  console.log(JSON.stringify(await gate.gateGoogleSignIn(data.user!, a.next)));
} else if (a.fn === "gate_nokey") {
  const { data } = await createAdminClient()!.auth.admin.getUserById(a.id);
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  console.log(JSON.stringify(await gate.gateGoogleSignIn(data.user!, a.next)));
}
