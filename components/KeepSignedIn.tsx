"use client";
import { useEffect } from "react";

/** Renews the sign-in of someone who uses the app, so it doesn't end in the middle of work. */
export function KeepSignedIn() {
  useEffect(() => { void fetch("/api/auth/get-session").catch(() => {}); }, []);
  return null;
}
