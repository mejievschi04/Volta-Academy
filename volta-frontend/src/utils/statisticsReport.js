/** Rândurile vin ca liste de valori ({ columns, rows }), ca răspunsul să fie mic; aici redevin obiecte. */
function unpack(table) {
	if (!table || Array.isArray(table)) return table || [];
	const { columns = [], rows = [] } = table;
	return rows.map((values) => Object.fromEntries(columns.map((column, index) => [column, values[index]])));
}

export function expandStatisticsReport(data) {
	if (!data || Array.isArray(data.test_results)) return data;
	const { test_titles: titles = {}, ...rest } = data;
	return {
		...rest,
		enrollments: unpack(data.enrollments),
		test_results: unpack(data.test_results).map((row) => ({ ...row, test_title: titles[`${row.kind}:${row.test_id}`] ?? null })),
	};
}
