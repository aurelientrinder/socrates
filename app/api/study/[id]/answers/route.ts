import { ExamError, saveStudyAnswers } from "@/src/server";

export const dynamic = "force-dynamic";

/** PUT /api/study/[id]/answers — autosave draft answers and reMarkable sketches for an active problem. */
export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	try {
		const body = (await req.json().catch(() => ({}))) as { problemId?: unknown; answers?: unknown };
		if (typeof body.problemId !== "string" || !body.problemId) {
			return Response.json({ error: "problemId is required." }, { status: 400 });
		}
		return Response.json(saveStudyAnswers(id, body.problemId, body.answers));
	} catch (err) {
		if (err instanceof ExamError) {
			return Response.json(err.body ?? { error: err.message }, { status: err.status });
		}
		return Response.json({ error: err instanceof Error ? err.message : "Could not save answers." }, { status: 500 });
	}
}
