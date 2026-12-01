import { getStudyView } from "@/src/server";

export const dynamic = "force-dynamic";

/** GET /api/study/[id] — the sanitized StudyView (solutions hidden until graded). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const view = getStudyView(id);
	if (!view) return Response.json({ error: "Study session not found." }, { status: 404 });
	return Response.json(view);
}
