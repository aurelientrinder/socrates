"use client";

import { usePathname } from "next/navigation";
import { AppShell, SidebarProvider } from "@/components/sidebar";
import { ActivityProvider } from "@/components/activity-dock";
import { ServerEventsProvider } from "@/components/server-events";
import { AppearanceProvider } from "@/components/settings/appearance";
import { ReviewReminder } from "@/components/review-reminder";
import { PwaRegister } from "@/components/pwa-register";
import { TooltipProvider } from "@/components/ui/tooltip";

export function AppFrame({ children }: { children: React.ReactNode }) {
	const pathname = usePathname();
	if (pathname === "/login") {
		return <>{children}</>;
	}

	return (
		<>
			{/* The notification channel rides OUTSIDE everything: sidebar, dock,
				 and pages all subscribe as the polls retire (push S3, 2026-10-02). */}
			<ServerEventsProvider>
				<AppearanceProvider>
					<SidebarProvider>
						<ActivityProvider>
							<TooltipProvider>
								<AppShell>{children}</AppShell>
							</TooltipProvider>
						</ActivityProvider>
					</SidebarProvider>
				</AppearanceProvider>
			</ServerEventsProvider>
			{/* The opt-in daily review reminder (spaced repetition): renders nothing. */}
			<ReviewReminder />
			<PwaRegister />
		</>
	);
}
