import { ExamError, startStudySession } from "@/src/server";

export const dynamic = "force-dynamic";

/** POST /api/study — create a Study mode chat session and begin generating Problem 1. */
export async function POST(req: Request) {
	try {
		const body = (await req.json().catch(() => ({}))) as { scope?: unknown; noteIds?: unknown };
		const created = startStudySession(body);
		return Response.json(created, { status: 201 });
	} catch (err) {
		if (err instanceof ExamError) {
			return Response.json(err.body ?? { error: err.message }, { status: err.status });
		}
		return Response.json({ error: err instanceof Error ? err.message : "Could not start the study session." }, { status: 500 });
	}
}
