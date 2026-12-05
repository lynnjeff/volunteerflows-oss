"use client";
export function PrintButton() {
  return <button type="button" className="mh-bt sm ghost" onClick={() => window.print()}>Print</button>;
}
