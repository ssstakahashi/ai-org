"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import {
	deleteAppRequirementImage,
	uploadAppRequirementImage,
} from "@/app/actions";
import { recoverFromStaleServerAction } from "@/lib/server-action-client";
import { toWebpFile } from "@/lib/to-webp";
import {
	MAX_REQUIREMENT_IMAGES,
	MAX_REQUIREMENT_IMAGE_BYTES,
	REQUIREMENT_IMAGE_ACCEPT,
	type AppRequirementImage,
} from "@/lib/types";

const SCREENSHOT_WEBP_QUALITY = 0.92;

type Props = {
	requirementId: string;
	images: AppRequirementImage[];
};

function imageLabel(image: AppRequirementImage): string {
	return image.caption || image.file_name || "添付画像";
}

export function AppRequirementImages({ requirementId, images }: Props) {
	const router = useRouter();
	const lightboxRef = useRef<HTMLDialogElement>(null);
	const [busy, setBusy] = useState(false);
	const [problems, setProblems] = useState<string[]>([]);
	const [caption, setCaption] = useState("");
	const [viewingId, setViewingId] = useState<string | null>(null);

	const viewingIndex = images.findIndex((image) => image.id === viewingId);
	const viewing = viewingIndex >= 0 ? images[viewingIndex] : null;

	useEffect(() => {
		const dialog = lightboxRef.current;
		if (viewing && dialog && !dialog.open) dialog.showModal();
		if (!viewing && dialog?.open) dialog.close();
	}, [viewing]);

	async function onFilesSelected(event: ChangeEvent<HTMLInputElement>) {
		const input = event.currentTarget;
		const files = Array.from(input.files ?? []);
		input.value = "";
		if (files.length === 0 || busy) return;

		const remaining = MAX_REQUIREMENT_IMAGES - images.length;
		if (remaining <= 0) {
			setProblems([`画像は ${MAX_REQUIREMENT_IMAGES} 枚までです`]);
			return;
		}
		const targets = files.slice(0, remaining);
		const next: string[] = [];
		if (files.length > targets.length) {
			next.push(
				`上限のため ${files.length - targets.length} 枚は登録していません（最大 ${MAX_REQUIREMENT_IMAGES} 枚）`,
			);
		}

		setBusy(true);
		setProblems([]);
		for (const file of targets) {
			try {
				if (!REQUIREMENT_IMAGE_ACCEPT.split(",").includes(file.type)) {
					next.push(`${file.name}: PNG・JPEG・WebP のみ登録できます`);
					continue;
				}
				const webp = await toWebpFile(file, SCREENSHOT_WEBP_QUALITY);
				if (webp.size > MAX_REQUIREMENT_IMAGE_BYTES) {
					next.push(`${file.name}: 8MB 以下にしてください`);
					continue;
				}
				const formData = new FormData();
				formData.set("requirement_id", requirementId);
				formData.set("image", webp);
				formData.set("caption", caption);
				const result = await uploadAppRequirementImage(formData);
				if (!result.ok) next.push(`${file.name}: ${result.error}`);
			} catch (error) {
				if (recoverFromStaleServerAction(error)) return;
				console.error(error);
				next.push(`${file.name}: 画像を保存できませんでした`);
			}
		}
		setProblems(next);
		setCaption("");
		setBusy(false);
		router.refresh();
	}

	async function onDelete(image: AppRequirementImage) {
		if (busy) return;
		if (!window.confirm(`「${imageLabel(image)}」を削除しますか？`)) return;
		setBusy(true);
		setProblems([]);
		try {
			const formData = new FormData();
			formData.set("requirement_id", requirementId);
			formData.set("image_id", image.id);
			const result = await deleteAppRequirementImage(formData);
			if (!result.ok) setProblems([result.error]);
		} catch (error) {
			if (recoverFromStaleServerAction(error)) return;
			console.error(error);
			setProblems(["画像を削除できませんでした"]);
		} finally {
			setBusy(false);
			router.refresh();
		}
	}

	function showNeighbor(step: number) {
		if (images.length === 0 || viewingIndex < 0) return;
		const next = (viewingIndex + step + images.length) % images.length;
		setViewingId(images[next].id);
	}

	return (
		<section className="requirement-images">
			<h4>
				画像（{images.length}/{MAX_REQUIREMENT_IMAGES}）
			</h4>
			{images.length > 0 ? (
				<ul className="requirement-image-grid">
					{images.map((image) => (
						<li key={image.id} className="requirement-image-card">
							<button
								type="button"
								className="requirement-image-thumb"
								aria-label={`${imageLabel(image)} を拡大`}
								onClick={() => setViewingId(image.id)}
							>
								{/* eslint-disable-next-line @next/next/no-img-element -- 要件の添付画像 */}
								<img src={image.url} alt={imageLabel(image)} loading="lazy" />
							</button>
							{image.caption ? (
								<p className="requirement-image-caption">{image.caption}</p>
							) : null}
							<button
								type="button"
								className="requirement-image-delete"
								disabled={busy}
								onClick={() => void onDelete(image)}
							>
								削除
							</button>
						</li>
					))}
				</ul>
			) : (
				<p className="notes">画像はまだありません</p>
			)}
			{images.length < MAX_REQUIREMENT_IMAGES ? (
				<div className="requirement-image-upload">
					<label>
						<span>キャプション（任意）</span>
						<input
							value={caption}
							maxLength={200}
							disabled={busy}
							onChange={(event) => setCaption(event.target.value)}
							placeholder="例: 一覧画面の改善案"
						/>
					</label>
					<label>
						<span>
							{busy ? "アップロード中…" : "画像を追加（PNG・JPEG・WebP、8MBまで、複数可）"}
						</span>
						<input
							type="file"
							accept={REQUIREMENT_IMAGE_ACCEPT}
							multiple
							disabled={busy}
							onChange={(event) => void onFilesSelected(event)}
						/>
					</label>
				</div>
			) : (
				<p className="notes">上限の {MAX_REQUIREMENT_IMAGES} 枚に達しています</p>
			)}
			{problems.map((problem) => (
				<p key={problem} className="requirement-item-test-error" role="alert">
					{problem}
				</p>
			))}

			<dialog
				ref={lightboxRef}
				className="requirement-image-lightbox"
				onClose={() => setViewingId(null)}
				onClick={(event) => {
					if (event.target === lightboxRef.current) setViewingId(null);
				}}
			>
				{viewing ? (
					<div className="requirement-image-lightbox-body">
						{/* eslint-disable-next-line @next/next/no-img-element -- 要件の添付画像 */}
						<img src={viewing.url} alt={imageLabel(viewing)} />
						{viewing.caption ? <p>{viewing.caption}</p> : null}
						<div className="requirement-image-lightbox-actions">
							{images.length > 1 ? (
								<>
									<button type="button" onClick={() => showNeighbor(-1)}>
										前へ
									</button>
									<span>
										{viewingIndex + 1} / {images.length}
									</span>
									<button type="button" onClick={() => showNeighbor(1)}>
										次へ
									</button>
								</>
							) : null}
							<button type="button" onClick={() => setViewingId(null)}>
								閉じる
							</button>
						</div>
					</div>
				) : null}
			</dialog>
		</section>
	);
}
