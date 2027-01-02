// Compares what is measured (measure.js) with goals.json.
//   goal   where the number should get to. A step of the plan is done when all its numbers are there and
//          its boxes in PLAN.md are ticked.
//   limit  how bad it may be meanwhile: what has been reached so far. Moved by --record, only for the better.
//   budget room to use, not a gain to keep: its limit stays.

const isWorse = (better, value, than) => (better === 'less' ? value > than : value < than);

/** The boxes not ticked yet under each heading of the plan: {M1: 6, ...}. */
export function openTasks(plan) {
	const open = {};
	let step = null;
	for (const line of plan.split(/\r?\n/)) {
		const heading = line.match(/^## (\S+)/);
		if (heading) step = heading[1];
		else if (/^- \[ \]/.test(line)) open[step] = (open[step] ?? 0) + 1;
	}
	return open;
}

export function compare(goals, measured, open = {}) {
	const rows = Object.entries(goals.measures).map(([name, goal]) => {
		const { value } = measured[name];
		return { name, ...goal, value, worse: isWorse(goal.better, value, goal.limit), reached: !isWorse(goal.better, value, goal.goal) };
	});
	const steps = goals.steps.map((step) => ({
		...step,
		open: open[step.id] ?? 0,
		done: !open[step.id] && rows.filter((row) => row.step === step.id).every((row) => row.reached),
	}));
	return { rows, steps, next: steps.find((step) => !step.done) };
}

/** Moves each limit to what is measured where that is better. Returns what moved. */
export function tighten(goals, measured) {
	const moved = [];
	for (const [name, goal] of Object.entries(goals.measures)) {
		const { value } = measured[name];
		if (goal.budget || value === goal.limit || isWorse(goal.better, value, goal.limit)) continue;
		moved.push(`${name} ${goal.limit} -> ${value}`);
		goal.limit = value;
	}
	return moved;
}
