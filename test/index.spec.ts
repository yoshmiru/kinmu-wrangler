import {
	env,
	createExecutionContext,
	waitOnExecutionContext,
	SELF,
} from "cloudflare:test";
import { describe, it, expect } from "vitest";
import worker from "../src";

describe("Kinmu App", () => {
	describe("Root route", () => {
		it('responds with welcome message', async () => {
			const request = new Request("http://example.com/");
			const response = await worker.fetch(request, env, createExecutionContext());
			const text = await response.text();
			expect(text).toContain("ようこそ！");
		});
    });

	describe("Work Entries", () => {
		it('returns 303 redirect on successful update', async () => {
            // Initialize database
            const schema = `
                CREATE TABLE IF NOT EXISTS clients (id TEXT PRIMARY KEY, name TEXT, hourly_rate REAL, closing_day INTEGER);
                CREATE TABLE IF NOT EXISTS work_entries (id TEXT PRIMARY KEY, client_id TEXT, work_date TEXT, start_time TEXT, end_time TEXT, break_hours REAL, description TEXT);
            `;
            await env.KINMU_DB.exec(schema);

			const id = "test-id";
			const formData = new FormData();
			formData.append("client_id", "client-1");
			formData.append("work_date", "2026-05-25");
			formData.append("start_time", "09:00");
			formData.append("end_time", "18:00");
			formData.append("break_hours", "1.0");

			const request = new Request(`http://example.com/work-entries/${id}`, {
				method: "PUT",
				body: formData,
			});
			
			const response = await worker.fetch(request, env, createExecutionContext());
			
			expect(response.status).toBe(303);
            expect(response.headers.get("Location")).toBe("/work-entries");
		});

		it('displays entry amount and total amount in work entries list', async () => {
			const schema = `
				CREATE TABLE IF NOT EXISTS clients (id TEXT PRIMARY KEY, name TEXT, hourly_rate REAL, closing_day INTEGER);
				CREATE TABLE IF NOT EXISTS work_entries (id TEXT PRIMARY KEY, client_id TEXT, work_date TEXT, start_time TEXT, end_time TEXT, break_hours REAL, description TEXT);
			`;
			await env.KINMU_DB.exec(schema);

			await env.KINMU_DB.prepare("INSERT OR REPLACE INTO clients (id, name, hourly_rate, closing_day) VALUES (?, ?, ?, ?)").bind("c1", "テスト株式会社", 1500, 31).run();
			await env.KINMU_DB.prepare("INSERT OR REPLACE INTO work_entries (id, client_id, work_date, start_time, end_time, break_hours, description) VALUES (?, ?, ?, ?, ?, ?, ?)").bind("w1", "c1", "2026-10-04", "09:00", "18:00", 1.0, "テスト作業").run();

			const request = new Request("http://example.com/work-entries?month_filter=2026-10");
			const response = await worker.fetch(request, env, createExecutionContext());
			const text = await response.text();

			expect(response.status).toBe(200);
			expect(text).toContain("金額");
			expect(text).toContain("12,000円");
			expect(text).toContain("合計金額: 12,000円");
		});
	});
});
