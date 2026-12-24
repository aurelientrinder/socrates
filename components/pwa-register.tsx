"use client";

import { useEffect } from "react";

/** Registers the lightweight PWA service worker. */
export function PwaRegister() {
	useEffect(() => {
		if (typeof window === "undefined") return;
		if (!("serviceWorker" in navigator)) return;
		navigator.serviceWorker.register("/sw.js").catch(() => undefined);
	}, []);
	return null;
}
