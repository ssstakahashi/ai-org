import { listCategories, listEmployees, listTags, listTaskGroups, listTasks } from "@/app/actions";
import { AppHeader } from "@/components/AppHeader";
import { TodayTaskCreateButton, TodayTaskCreateProvider } from "@/components/TodayTaskCreate";
import { TodayTaskList } from "@/components/TodayTaskList";
import { rankEmployeeIdsByTaskCount, selectTodayTasks } from "@/lib/task-views";

export const dynamic = "force-dynamic";

export default async function TodayTasksPage() {
	const [tasks, employees, categories, taskGroups, tags] = await Promise.all([
		listTasks(),
		listEmployees(),
		listCategories(),
		listTaskGroups(),
		listTags(),
	]);
	const selection = selectTodayTasks(tasks);

	return (
		<main className="page">
			<AppHeader
				title="今日のタスク"
				lede="昨日・今日・明日のタスクです。完了にすると業務台帳のステータスが完了になります。一昨日以前の未了は下にまとめています。"
			/>

			<TodayTaskCreateProvider
				employees={employees}
				categories={categories}
				taskGroups={taskGroups}
				tags={tags}
				employeeIdsByTaskCount={rankEmployeeIdsByTaskCount(employees, tasks)}
			>
				<div className="today-toolbar">
					<div className="task-actions">
						<TodayTaskCreateButton dateKey={selection.todayKey} />
					</div>
				</div>

				<section className="today-day-grid">
					<section className="panel today-day-panel is-yesterday">
						<div className="panel-head">
							<h2>昨日（{selection.yesterdayKey}）</h2>
							<div className="task-actions">
								<p className="empty">{selection.yesterday.length} 件</p>
								<TodayTaskCreateButton
									dateKey={selection.yesterdayKey}
									label="追加"
									className="ghost"
									ariaLabel={`${selection.yesterdayKey} にタスクを追加`}
								/>
							</div>
						</div>
						<TodayTaskList tasks={selection.yesterday} empty="昨日にかかるタスクはありません。" />
					</section>

					<section className="panel today-day-panel is-today">
						<div className="panel-head">
							<h2>今日（{selection.todayKey}）</h2>
							<div className="task-actions">
								<p className="empty">{selection.today.length} 件</p>
								<TodayTaskCreateButton
									dateKey={selection.todayKey}
									label="追加"
									className="ghost"
									ariaLabel={`${selection.todayKey} にタスクを追加`}
								/>
							</div>
						</div>
						<TodayTaskList tasks={selection.today} empty="今日にかかるタスクはありません。" />
					</section>

					<section className="panel today-day-panel is-tomorrow">
						<div className="panel-head">
							<h2>明日（{selection.tomorrowKey}）</h2>
							<div className="task-actions">
								<p className="empty">{selection.tomorrow.length} 件</p>
								<TodayTaskCreateButton
									dateKey={selection.tomorrowKey}
									label="追加"
									className="ghost"
									ariaLabel={`${selection.tomorrowKey} にタスクを追加`}
								/>
							</div>
						</div>
						<TodayTaskList tasks={selection.tomorrow} empty="明日にかかるタスクはありません。" />
					</section>
				</section>

				<section className="panel">
					<div className="panel-head">
						<h2>一昨日以前の未了（{selection.beforeYesterdayKey} まで）</h2>
						<p className="empty">{selection.unfinishedBeforeYesterday.length} 件</p>
					</div>
					<TodayTaskList
						tasks={selection.unfinishedBeforeYesterday}
						empty="一昨日以前に終わるはずで未完了のタスクはありません。"
					/>
				</section>
			</TodayTaskCreateProvider>
		</main>
	);
}
