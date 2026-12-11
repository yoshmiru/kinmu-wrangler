import { env, createExecutionContext } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import worker from "../src";

// テスト用: 許可IPをバインディングに渡し、リクエストにも同じIPのヘッダーを付ける。
// (本番では Cloudflare が CF-Connecting-IP を付与する)
const ALLOWED_IP = "127.0.0.1";
const testEnv = { ...env, ALLOWED_IPS: ALLOWED_IP };

const callApp = (
	path: string,
	init: RequestInit & { headers?: Record<string, string> } = {},
	withIp = true,
) => {
	const headers = { ...(withIp ? { "CF-Connecting-IP": ALLOWED_IP } : {}), ...(init.headers ?? {}) };
	const request = new Request(`http://example.com${path}`, { ...init, headers });
	return worker.fetch(request, testEnv, createExecutionContext());
};

const initSchema = async () => {
	await env.KINMU_DB.exec(
		"CREATE TABLE IF NOT EXISTS clients (id TEXT PRIMARY KEY, name TEXT, hourly_rate REAL, closing_day INTEGER);",
	);
	await env.KINMU_DB.exec(
		"CREATE TABLE IF NOT EXISTS work_entries (id TEXT PRIMARY KEY, client_id TEXT, work_date TEXT, start_time TEXT, end_time TEXT, break_hours REAL, description TEXT);",
	);
};

const workEntryForm = (overrides: Record<string, string> = {}) => {
	const formData = new FormData();
	const values = {
		client_id: "client-1",
		work_date: "2026-05-25",
		start_time: "09:00",
		end_time: "18:00",
		break_hours: "1.0",
		...overrides,
	};
	for (const [key, value] of Object.entries(values)) formData.append(key, value);
	return formData;
};

describe("Kinmu App", () => {
	describe("Access control (IP restriction)", () => {
		it("allows a request from an allowed IP", async () => {
			const response = await callApp("/");
			expect(response.status).toBe(200);
		});

		it("returns 403 for an IP that is not allowed", async () => {
			const response = await callApp("/clients", { headers: { "CF-Connecting-IP": "203.0.113.1" } });
			expect(response.status).toBe(403);
		});

		it("returns 403 when the CF-Connecting-IP header is missing", async () => {
			const response = await callApp("/clients", {}, false);
			expect(response.status).toBe(403);
		});
	});

	describe("Root route", () => {
		it("responds with welcome message", async () => {
			const response = await callApp("/");
			const text = await response.text();
			expect(text).toContain("ようこそ！");
		});
	});

	describe("Work Entries", () => {
		it("returns 303 redirect on successful update", async () => {
			await initSchema();

			const response = await callApp("/work-entries/test-id", {
				method: "PUT",
				body: workEntryForm(),
			});

			expect(response.status).toBe(303);
			expect(response.headers.get("Location")).toBe("/work-entries");
		});

		it("rejects an invalid date or time format", async () => {
			await initSchema();

			const badDate = await callApp("/work-entries", {
				method: "POST",
				body: workEntryForm({ work_date: "<b>2026</b>" }),
			});
			expect(badDate.status).toBe(400);

			const badTime = await callApp("/work-entries", {
				method: "POST",
				body: workEntryForm({ start_time: "25:99" }),
			});
			expect(badTime.status).toBe(400);
		});

		it("displays entry amount and total amount in work entries list", async () => {
			await initSchema();

			await env.KINMU_DB.prepare(
				"INSERT OR REPLACE INTO clients (id, name, hourly_rate, closing_day) VALUES (?, ?, ?, ?)",
			).bind("c1", "テスト株式会社", 1500, 31).run();
			await env.KINMU_DB.prepare(
				"INSERT OR REPLACE INTO work_entries (id, client_id, work_date, start_time, end_time, break_hours, description) VALUES (?, ?, ?, ?, ?, ?, ?)",
			).bind("w1", "c1", "2026-10-04", "09:00", "18:00", 1.0, "テスト作業").run();

			const response = await callApp("/work-entries?month_filter=2026-10");
			const text = await response.text();

			expect(response.status).toBe(200);
			expect(text).toContain("金額");
			expect(text).toContain("12,000円");
			expect(text).toContain("合計金額: 12,000円");
		});
	});

	describe("XSS protection", () => {
		it("escapes client names and descriptions in HTML output", async () => {
			await initSchema();

			const script = "<script>alert(1)</script>";
			await env.KINMU_DB.prepare(
				"INSERT OR REPLACE INTO clients (id, name, hourly_rate, closing_day) VALUES (?, ?, ?, ?)",
			).bind("xss-c", script, 1000, 31).run();
			await env.KINMU_DB.prepare(
				"INSERT OR REPLACE INTO work_entries (id, client_id, work_date, start_time, end_time, break_hours, description) VALUES (?, ?, ?, ?, ?, ?, ?)",
			).bind("xss-w", "xss-c", "2026-11-01", "09:00", "10:00", 0, script).run();

			const clientsPage = await (await callApp("/clients")).text();
			expect(clientsPage).not.toContain(script);
			expect(clientsPage).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");

			const entriesPage = await (await callApp("/work-entries?month_filter=2026-11")).text();
			expect(entriesPage).not.toContain(script);
			expect(entriesPage).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
		});
	});
});
