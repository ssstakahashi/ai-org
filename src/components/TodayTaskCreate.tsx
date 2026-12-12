"use client";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { createTask } from "@/app/actions";
import { TaskForm } from "@/components/TaskForm";
import type { Category, Employee, Tag, TaskGroup } from "@/lib/types";

type OpenCreate = (dateKey: string) => void;

const TodayTaskCreateContext = createContext<OpenCreate | null>(null);

type ProviderProps = {
	employees: Employee[];
	categories: Category[];
	taskGroups: TaskGroup[];
	tags: Tag[];
	employeeIdsByTaskCount?: string[];
	children: ReactNode;
};

/** 業務台帳と同じ新規タスクのダイアログ（TaskForm）を、今日のタスク画面で使うための入れ物 */
export function TodayTaskCreateProvider({
	employees,
	categories,
	taskGroups,
	tags,
	employeeIdsByTaskCount,
	children,
}: ProviderProps) {
	const router = useRouter();
	const dialogRef = useRef<HTMLDialogElement>(null);
	const [formKey, setFormKey] = useState(0);
	const [defaultStartAt, setDefaultStartAt] = useState("");
	const [defaultEndAt, setDefaultEndAt] = useState("");

	const openCreate = useCallback((dateKey: string) => {
		// 業務台帳のカレンダーで日付をクリックしたときと同じ時刻（開始 09:00・終了 18:00）
		setDefaultStartAt(dateKey + "T09:00");
		setDefaultEndAt(dateKey + "T18:00");
		setFormKey((value) => value + 1);
		dialogRef.current?.showModal();
	}, []);

	const closeCreate = useCallback(() => {
		dialogRef.current?.close();
	}, []);

	async function handleCreate(formData: FormData): Promise<{ error?: string }> {
		const result = await createTask(formData);
		if (result.error) return result;
		closeCreate();
		try {
			router.refresh();
		} catch {
			window.location.reload();
		}
		return {};
	}

	return (
		<TodayTaskCreateContext.Provider value={openCreate}>
			{children}
			<dialog
				ref={dialogRef}
				className="task-dialog"
				onClick={(event) => {
					if (event.target === dialogRef.current) closeCreate();
				}}
			>
				<div className="task-dialog-panel">
					<div className="task-dialog-head">
						<h2>新規タスク</h2>
						<button type="button" className="ghost" onClick={closeCreate}>
							閉じる
						</button>
					</div>
					<TaskForm
						key={formKey}
						employees={employees}
						employeeIdsByTaskCount={employeeIdsByTaskCount}
						categories={categories}
						taskGroups={taskGroups}
						tags={tags}
						action={handleCreate}
						defaultStartAt={defaultStartAt}
						defaultEndAt={defaultEndAt}
						defaultStatus="approved"
					/>
				</div>
			</dialog>
		</TodayTaskCreateContext.Provider>
	);
}

type ButtonProps = {
	/** 開始・終了の初期値にする日付（日本時間 YYYY-MM-DD） */
	dateKey: string;
	label?: string;
	className?: string;
	ariaLabel?: string;
};

export function TodayTaskCreateButton({
	dateKey,
	label = "新規タスク",
	className = "primary",
	ariaLabel,
}: ButtonProps) {
	const openCreate = useContext(TodayTaskCreateContext);
	return (
		<button
			type="button"
			className={className}
			aria-label={ariaLabel}
			onClick={() => openCreate?.(dateKey)}
		>
			{label}
		</button>
	);
}
