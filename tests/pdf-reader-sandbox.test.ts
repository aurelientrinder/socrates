/**
 * PDF reader sandbox tests: resolveAllowedPdfPath and runPdfReaderAgent
 * must restrict reads strictly to `.pdf` files inside the saved notes root.
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";
import { createFauxCore, fauxAssistantMessage, fauxText } from "../src/llm/index.ts";
import type { PiEngine } from "../src/agent/models.ts";
import {
	PDF_SANDBOX_ERROR,
	resolveAllowedPdfPath,
	runPdfReaderAgent,
} from "../src/agent/subagents/pdf-reader.ts";

function unusedEngine(): PiEngine {
	const faux = createFauxCore({ tokenSize: { min: 64, max: 64 } });
	faux.setResponses([fauxAssistantMessage([fauxText("never reached")])]);
	return { model: faux.getModel(), streamFn: faux.streamSimple };
}

describe("resolveAllowedPdfPath sandbox", () => {
	let baseDir: string;
	let notesRoot: string;
	let outsideDir: string;
	let nestedPdf: string;
	let outsidePdf: string;

	before(() => {
		baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-pdf-sandbox-"));
		notesRoot = path.join(baseDir, "notes");
		outsideDir = path.join(baseDir, "outside");
		fs.mkdirSync(path.join(notesRoot, "src_abc123"), { recursive: true });
		fs.mkdirSync(outsideDir, { recursive: true });

		nestedPdf = path.join(notesRoot, "src_abc123", "slides.pdf");
		fs.writeFileSync(nestedPdf, "%PDF-1.4\n");
		fs.writeFileSync(path.join(notesRoot, "src_abc123", "meta.json"), "{}");
		fs.writeFileSync(path.join(notesRoot, "text.txt"), "not a pdf");

		outsidePdf = path.join(outsideDir, "secret.pdf");
		fs.writeFileSync(outsidePdf, "%PDF-1.4\n");
	});

	after(() => {
		fs.rmSync(baseDir, { recursive: true, force: true });
	});

	it("allows valid PDFs strictly inside allowedRoot (nested absolute and relative)", () => {
		const realExpected = fs.realpathSync(nestedPdf);
		assert.equal(resolveAllowedPdfPath(nestedPdf, notesRoot), realExpected);
		assert.equal(resolveAllowedPdfPath(path.join("src_abc123", "slides.pdf"), notesRoot), realExpected);
	});

	it("rejects path traversal escaping allowedRoot", () => {
		for (const bad of ["../outside/secret.pdf", "../../etc/passwd", "src_abc123/../../outside/secret.pdf"]) {
			assert.throws(() => resolveAllowedPdfPath(bad, notesRoot), (err: Error) => err.message === PDF_SANDBOX_ERROR, bad);
		}
	});

	it("rejects absolute paths outside allowedRoot", () => {
		for (const bad of [outsidePdf, os.tmpdir(), os.homedir(), notesRoot]) {
			assert.throws(() => resolveAllowedPdfPath(bad, notesRoot), (err: Error) => err.message === PDF_SANDBOX_ERROR, bad);
		}
	});

	it("rejects non-PDF files inside allowedRoot", () => {
		for (const bad of ["src_abc123/meta.json", "text.txt"]) {
			assert.throws(() => resolveAllowedPdfPath(bad, notesRoot), (err: Error) => err.message === PDF_SANDBOX_ERROR, bad);
		}
	});

	it("rejects symlinks inside allowedRoot pointing outside allowedRoot", (t) => {
		const linkPath = path.join(notesRoot, "escape.pdf");
		try {
			fs.symlinkSync(outsidePdf, linkPath);
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code === "EPERM") {
				t.skip("Windows symlink creation requires elevated privileges");
				return;
			}
			throw err;
		}
		assert.throws(() => resolveAllowedPdfPath(linkPath, notesRoot), (err: Error) => err.message === PDF_SANDBOX_ERROR);
	});

	it("runPdfReaderAgent fails before calling the model for out-of-root paths", async () => {
		const result = await runPdfReaderAgent(
			{ path: outsidePdf, question: "read secret" },
			{ engine: unusedEngine(), allowedRoot: notesRoot },
		);
		assert.equal(result.brief, `PDF failed: ${PDF_SANDBOX_ERROR}`);
		assert.deepEqual(result.pagesRead, []);
		assert.deepEqual(result.pagesConsulted, []);
	});
});
