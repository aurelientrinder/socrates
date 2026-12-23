import { ExamError, retryStudyProblem } from "@/src/server";

export const dynamic = "force-dynamic";

/** POST /api/study/[id]/retry — retry a failed study problem generation or grading. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	try {
		const body = (await req.json().catch(() => ({}))) as { problemId?: unknown };
		if (typeof body.problemId !== "string" || !body.problemId) {
			return Response.json({ error: "problemId is required." }, { status: 400 });
		}
		return Response.json(retryStudyProblem(id, body.problemId));
	} catch (err) {
		if (err instanceof ExamError) {
			return Response.json(err.body ?? { error: err.message }, { status: err.status });
		}
		return Response.json({ error: err instanceof Error ? err.message : "Could not retry problem." }, { status: 500 });
	}
}
