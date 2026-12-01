import { ExamError, solveStudyProblem } from "@/src/server";

export const dynamic = "force-dynamic";

/** POST /api/study/[id]/solve — grade the active study problem and trigger the AI follow-up. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	try {
		const body = (await req.json().catch(() => ({}))) as { problemId?: unknown; answers?: unknown };
		if (typeof body.problemId !== "string" || !body.problemId) {
			return Response.json({ error: "problemId is required." }, { status: 400 });
		}
		return Response.json(solveStudyProblem(id, body.problemId, body.answers));
	} catch (err) {
		if (err instanceof ExamError) {
			return Response.json(err.body ?? { error: err.message }, { status: err.status });
		}
		return Response.json({ error: err instanceof Error ? err.message : "Could not solve problem." }, { status: 500 });
	}
}
