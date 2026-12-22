declare module '*.sql?raw' {
	const sql: string;
	export default sql;
}

declare module '*.html?raw' {
	const html: string;
	export default html;
}
