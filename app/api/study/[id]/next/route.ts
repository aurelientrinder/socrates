import { ExamError, requestNextStudyProblem } from "@/src/server";

export const dynamic = "force-dynamic";

/** POST /api/study/[id]/next — start generating the next verified study problem inline. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	try {
		return Response.json(requestNextStudyProblem(id));
	} catch (err) {
		if (err instanceof ExamError) {
			return Response.json(err.body ?? { error: err.message }, { status: err.status });
		}
		return Response.json({ error: err instanceof Error ? err.message : "Could not start the next problem." }, { status: 500 });
	}
}
