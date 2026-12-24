import type { Metadata, Viewport } from "next";
import { JetBrains_Mono, Source_Sans_3 } from "next/font/google";
import "katex/dist/katex.min.css";
import "./globals.css";
import { AppFrame } from "@/components/app-frame";

// One font for every bit of UI text (owner, 2026-11-03): Source Sans 3
// for chrome, reading prose and titles alike; JetBrains Mono is kept only
// for code. globals.css maps both stored typeface sets onto this pair.
const ui = JetBrains_Mono({ subsets: ["latin"], variable: "--font-jetbrains" });
const prose = Source_Sans_3({ subsets: ["latin"], variable: "--font-sans3" });

/** Pre-paint theme script: sets <html class="dark"> and data-typeface from
 *  the last applied appearance BEFORE the first frame, so a light (or dark)
 *  user never sees the other palette flash. Reads localStorage;
 *  AppearanceProvider writes it and takes over once the settings record loads.
 *  Defaults = the factory. */
const BOOT_THEME_SCRIPT = `(function(){try{var b=JSON.parse(localStorage.getItem("lh.appearance.boot")||"null")||{};var m=b.mode||"light";if(m==="system")m=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";var d=document.documentElement;d.classList.toggle("dark",m==="dark");d.setAttribute("data-typeface",b.typeface==="classic"?"classic":"claude")}catch(e){}})()`;

export const metadata: Metadata = {
	title: "Socrates",
	description: "A teacher agent with a memory — sessions, quizzes, and a knowledge graph of what you know.",
	appleWebApp: {
		capable: true,
		statusBarStyle: "default",
		title: "Socrates",
	},
	icons: {
		icon: "/icon.svg",
		apple: "/icon.svg",
	},
};

export const viewport: Viewport = {
	themeColor: "#1c1917",
	width: "device-width",
	initialScale: 1,
	viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
	return (
		<html
			lang="en"
			data-typeface="claude"
			className={`${ui.variable} ${prose.variable}`}
			// The boot script below edits class/data-typeface before hydration.
			suppressHydrationWarning
		>
			<head>
				<script dangerouslySetInnerHTML={{ __html: BOOT_THEME_SCRIPT }} />
			</head>
			<body className="h-dvh overflow-hidden antialiased">
				<AppFrame>{children}</AppFrame>
			</body>
		</html>
	);
}
