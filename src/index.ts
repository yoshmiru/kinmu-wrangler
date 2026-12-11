// src/index.ts

import { Hono } from 'hono';
import type { D1Database } from '@cloudflare/workers-types';

// Extend the Env interface from worker-configuration.d.ts
// This interface is automatically merged by TypeScript, no explicit import needed if worker-configuration.d.ts is in tsconfig includes
interface Env {
	KINMU_DB: D1Database;
	ALLOWED_IPS: string; // Comma-separated list of allowed IPs
}

const app = new Hono<{ Bindings: Env }>();

app.use('*', async (c, next) => {
  const allowed = (c.env.ALLOWED_IPS ?? '').split(',').map(s => s.trim()).filter(Boolean);
  const ip = c.req.header('CF-Connecting-IP') ?? '';
  if (!allowed.includes(ip)) return c.text('Forbidden', 403);
  await next();
});

// HTMLエスケープ (XSS対策): ユーザー入力やDBの値をテンプレートに埋め込むときは必ず通す
const esc = (value: unknown): string =>
    String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

// 入力形式の検証 (保存前に弾く): 日付は YYYY-MM-DD、時刻は HH:MM
const isValidDate = (v: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(v);
const isValidTime = (v: string): boolean => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

// 日本時間(JST)の現在日時。Workers の実行環境は UTC のため、そのまま new Date() を使うと
// 日本時間の 0:00〜9:00 に「今日」「今月」が前日・前月になる。
const nowJst = (): Date => new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Tokyo' }));
const todayJst = (): string => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' }); // YYYY-MM-DD

// Helper to calculate duration in hours
const calculateDuration = (start: string, end: string, breakHours: number): number => {
    const [startHour, startMinute] = start.split(':').map(Number);
    const [endHour, endMinute] = end.split(':').map(Number);

    const startDate = new Date(0, 0, 0, startHour, startMinute);
    const endDate = new Date(0, 0, 0, endHour, endMinute);

    // Handle overnight shifts
    if (endDate < startDate) {
        endDate.setDate(endDate.getDate() + 1);
    }

    const durationMs = endDate.getTime() - startDate.getTime();
    const durationHours = durationMs / (1000 * 60 * 60);
    return Math.max(0, durationHours - breakHours);
};

// 締め日ごとの請求期間を計算するヘルパー関数
const getBillingCycleDates = (closingDay: number, targetMonthDate: Date = nowJst()): { startDate: string, endDate: string, periodText: string } => {
    // 基準となる月の末日を取得
    const endOfTargetMonth = new Date(targetMonthDate.getFullYear(), targetMonthDate.getMonth() + 1, 0);

    let periodEndDate: Date;
    if (closingDay === 31) {
        periodEndDate = endOfTargetMonth;
    } else {
        periodEndDate = new Date(targetMonthDate.getFullYear(), targetMonthDate.getMonth(), closingDay);
    }

    // 開始日は終了日の前月の締め日の翌日
    let periodStartDate: Date;
    if (closingDay === 31) {
        periodStartDate = new Date(periodEndDate.getFullYear(), periodEndDate.getMonth(), 1); // 終了月の1日
    } else {
        periodStartDate = new Date(periodEndDate.getFullYear(), periodEndDate.getMonth() - 1, closingDay + 1);
    }

    // YYYY-MM-DD 形式にフォーマット
    const formatDate = (date: Date): string => {
        const y = date.getFullYear();
        const m = String(date.getMonth() + 1).padStart(2, '0');
        const d = String(date.getDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
    };

    // 表示用の期間テキスト
    const periodText = `${periodStartDate.getFullYear()}年${periodStartDate.getMonth() + 1}月${periodStartDate.getDate()}日 ～ ${periodEndDate.getFullYear()}年${periodEndDate.getMonth() + 1}月${periodEndDate.getDate()}日`;

    return {
        startDate: formatDate(periodStartDate),
        endDate: formatDate(periodEndDate),
        periodText: periodText
    };
};

// Helper to wrap content with layout if not an HTMX request
const renderHtml = (c: any, html: string, title: string = "勤務表アプリ") => {
    if (c.req.header('HX-Request')) {
        return c.html(html);
    }

    return c.html(`
<!DOCTYPE html>
<html lang="ja">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${title}</title>
    <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/bulma@0.9.4/css/bulma.min.css">
    <script src="https://unpkg.com/htmx.org@1.9.10" integrity="sha384-D1Kt99CQMDuVetoL1lrYwg5t+9QdHe7NLX/SoJYkXDFfX37iInKRy5xLSi8nO7UC" crossorigin="anonymous"></script>
</head>
<body>
    <nav class="navbar is-light" role="navigation" aria-label="main navigation">
        <div class="navbar-brand">
            <a class="navbar-item" href="/">
                <h1 class="title is-4">勤務表アプリ</h1>
            </a>
            <a role="button" class="navbar-burger" aria-label="menu" aria-expanded="false" data-target="navbarBasicExample">
                <span aria-hidden="true"></span>
                <span aria-hidden="true"></span>
                <span aria-hidden="true"></span>
            </a>
        </div>
        <div id="navbarBasicExample" class="navbar-menu">
            <div class="navbar-start">
                <a class="navbar-item" href="/clients" hx-get="/clients" hx-trigger="click" hx-target="#content" hx-push-url="true">
                    取引先管理
                </a>
                <a class="navbar-item" href="/work-entries" hx-get="/work-entries" hx-trigger="click" hx-target="#content" hx-push-url="true">
                    勤務時間入力
                </a>
                <a class="navbar-item" href="/reports/billing" hx-get="/reports/billing" hx-trigger="click" hx-target="#content" hx-push-url="true">
                    請求レポート
                </a>
            </div>
        </div>
    </nav>

    <section class="section">
        <div class="container">
            <div id="content">
                ${html}
            </div>
        </div>
    </section>

    <footer class="footer">
        <div class="content has-text-centered">
            <p>
                <strong>勤務表アプリ</strong>
            </p>
        </div>
    </footer>
    <script>
    document.addEventListener('DOMContentLoaded', () => {
        // Get all "navbar-burger" elements
        const $navbarBurgers = Array.prototype.slice.call(document.querySelectorAll('.navbar-burger'), 0);

        // Check if there are any navbar burgers
        if ($navbarBurgers.length > 0) {
            // Add a click event on each of them
            $navbarBurgers.forEach(el => {
                el.addEventListener('click', () => {
                    // Get the target from the "data-target" attribute
                    const target = el.dataset.target;
                    const $target = document.getElementById(target);

                    // Toggle the "is-active" class on both the "navbar-burger" and the "navbar-menu"
                    el.classList.toggle('is-active');
                    $target.classList.toggle('is-active');
                });
            });
        }
    });
    </script>
</body>
</html>
    `);
};

// Root path - serves the main HTML page
app.get('/', async (c) => {
    return renderHtml(c, `
        <h1 class="title">ようこそ！</h1>
        <p>取引先を選んで勤務時間を入力してください。</p>
    `);
});

// Example route for /clients (will be replaced with actual D1 interaction)
app.get('/clients', async (c) => {
    const { KINMU_DB } = c.env;

    let clients: any[] = [];
    try {
        const { results } = await KINMU_DB.prepare("SELECT * FROM clients").all();
        clients = results || [];
    } catch (error: any) {
        console.error("Error fetching clients:", error);
        return c.html(`<div class="notification is-danger">エラーが発生しました: ${esc(error.message)}</div>`);
    }

    const clientRows = clients.map(client => `
        <tr>
            <td>${esc(client.name)}</td>
            <td>${client.hourly_rate}円</td>
            <td>${client.closing_day === 31 ? '月末' : `${client.closing_day}日`}</td>
            <td>
                <button class="button is-small is-info" hx-get="/clients/${client.id}/edit" hx-target="#content" hx-push-url="true">編集</button>
                <button class="button is-small is-danger ml-2" hx-delete="/clients/${client.id}" hx-confirm="本当に削除しますか？" hx-target="closest tr" hx-swap="outerHTML settle:1s">削除</button>
            </td>
        </tr>
    `).join('');

    return renderHtml(c, `
        <h2 class="title is-3">取引先一覧</h2>
        <button class="button is-primary" hx-get="/clients/new" hx-target="#content" hx-push-url="true">新規取引先登録</button>
        <div id="client-list-table" class="mt-4">
            ${clients.length > 0 ? `
                <table class="table is-striped is-hoverable is-fullwidth">
                    <thead>
                        <tr>
                            <th>名前</th>
                            <th>時給単価</th>
                            <th>締め日</th>
                            <th>アクション</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${clientRows}
                    </tbody>
                </table>
            ` : `
                <div class="notification is-info">
                    まだ取引先が登録されていません。新しい取引先を登録してください。
                </div>
            `}
        </div>
    `, "取引先一覧 - 勤務表アプリ");
});


app.get('/clients/new', async (c) => {
    return renderHtml(c, `
        <h2 class="title is-3">新規取引先登録</h2>
        <form hx-post="/clients" hx-target="#content" hx-push-url="true">
            <div class="field">
                <label class="label">取引先名</label>
                <div class="control">
                    <input class="input" type="text" name="name" required>
                </div>
            </div>
            <div class="field">
                <label class="label">時給単価 (円)</label>
                <div class="control">
                    <input class="input" type="number" name="hourly_rate" min="0" required>
                </div>
            </div>
            <div class="field">
                <label class="label">締め日</label>
                <div class="control">
                    <div class="select">
                        <select name="closing_day">
                            ${Array.from({ length: 30 }, (_, i) => i + 1).map(day => `<option value="${day}">${day}日</option>`).join('')}
                            <option value="31" selected>月末</option>
                        </select>
                    </div>
                </div>
            </div>
            <div class="field is-grouped">
                <div class="control">
                    <button class="button is-link" type="submit">登録</button>
                </div>
                <div class="control">
                    <button class="button is-link is-light" hx-get="/clients" hx-target="#content" hx-push-url="true">キャンセル</button>
                </div>
            </div>
        </form>
    `, "新規取引先登録 - 勤務表アプリ");
});

app.post('/clients', async (c) => {
    const { KINMU_DB } = c.env;
    const body = await c.req.parseBody();

    const name = body.name as string;
    const hourly_rate = parseFloat(body.hourly_rate as string);
    const closing_day = parseInt(body.closing_day as string, 10);

    if (!name || isNaN(hourly_rate) || isNaN(closing_day) || hourly_rate < 0 || closing_day < 1 || closing_day > 31) {
        return c.html(`<div class="notification is-danger">入力データが無効です。全ての項目を正しく入力してください。</div>`, 400);
    }

    const id = crypto.randomUUID(); // Generate a unique ID

    try {
        await KINMU_DB.prepare(
            "INSERT INTO clients (id, name, hourly_rate, closing_day) VALUES (?, ?, ?, ?)"
        ).bind(id, name, hourly_rate, closing_day).run();

        // HTMX will replace #content with the response from /clients
        c.header('HX-Trigger', 'clientAdded'); // Optional: trigger a custom event
        return c.redirect('/clients', 303); // Redirect to the clients list page
    } catch (error: any) {
        console.error("Error creating client:", error);
        return c.html(`<div class="notification is-danger">取引先の登録中にエラーが発生しました: ${esc(error.message)}</div>`, 500);
    }
});

app.get('/clients/:id/edit', async (c) => {
    const { KINMU_DB } = c.env;
    const clientId = c.req.param('id');

    if (!clientId) {
        return c.html(`<div class="notification is-danger">クライアントIDが指定されていません。</div>`, 400);
    }

    let client: any;
    try {
        client = await KINMU_DB.prepare("SELECT * FROM clients WHERE id = ?").bind(clientId).first();
    } catch (error: any) {
        console.error("Error fetching client for edit:", error);
        return c.html(`<div class="notification is-danger">クライアントの取得中にエラーが発生しました: ${esc(error.message)}</div>`, 500);
    }

    if (!client) {
        return c.html(`<div class="notification is-warning">指定されたクライアントが見つかりません。</div>`, 404);
    }

    return renderHtml(c, `
        <h2 class="title is-3">取引先情報編集</h2>
        <form hx-put="/clients/${client.id}" hx-target="#content" hx-push-url="true">
            <div class="field">
                <label class="label">取引先名</label>
                <div class="control">
                    <input class="input" type="text" name="name" value="${esc(client.name)}" required>
                </div>
            </div>
            <div class="field">
                <label class="label">時給単価 (円)</label>
                <div class="control">
                    <input class="input" type="number" name="hourly_rate" value="${client.hourly_rate}" min="0" required>
                </div>
            </div>
            <div class="field">
                <label class="label">締め日</label>
                <div class="control">
                    <div class="select">
                        <select name="closing_day">
                            ${Array.from({ length: 30 }, (_, i) => i + 1).map(day => `<option value="${day}" ${client.closing_day === day ? 'selected' : ''}>${day}日</option>`).join('')}
                            <option value="31" ${client.closing_day === 31 ? 'selected' : ''}>月末</option>
                        </select>
                    </div>
                </div>
            </div>
            <div class="field is-grouped">
                <div class="control">
                    <button class="button is-link" type="submit">更新</button>
                </div>
                <div class="control">
                    <button class="button is-link is-light" hx-get="/clients" hx-target="#content" hx-push-url="true">キャンセル</button>
                </div>
            </div>
        </form>
    `, "取引先情報編集 - 勤務表アプリ");
});

app.put('/clients/:id', async (c) => {
    const { KINMU_DB } = c.env;
    const clientId = c.req.param('id');
    const body = await c.req.parseBody();

    const name = body.name as string;
    const hourly_rate = parseFloat(body.hourly_rate as string);
    const closing_day = parseInt(body.closing_day as string, 10);

    if (!clientId || !name || isNaN(hourly_rate) || isNaN(closing_day) || hourly_rate < 0 || closing_day < 1 || closing_day > 31) {
        return c.html(`<div class="notification is-danger">入力データが無効です。全ての項目を正しく入力してください。</div>`, 400);
    }

    try {
        const { success } = await KINMU_DB.prepare(
            "UPDATE clients SET name = ?, hourly_rate = ?, closing_day = ? WHERE id = ?"
        ).bind(name, hourly_rate, closing_day, clientId).run();

        if (!success) {
            return c.html(`<div class="notification is-warning">クライアントの更新に失敗しました。クライアントが見つからない可能性があります。</div>`, 404);
        }

        // HTMX will replace #content with the response from /clients
        c.header('HX-Trigger', 'clientUpdated'); // Optional: trigger a custom event
        return c.redirect('/clients', 303); // Redirect to the clients list page
    } catch (error: any) {
        console.error("Error updating client:", error);
        return c.html(`<div class="notification is-danger">取引先の更新中にエラーが発生しました: ${esc(error.message)}</div>`, 500);
    }
});

app.delete('/clients/:id', async (c) => {
    const { KINMU_DB } = c.env;
    const clientId = c.req.param('id');

    if (!clientId) {
        return c.html(`<div class="notification is-danger">クライアントIDが指定されていません。</div>`, 400);
    }

    try {
        const { success } = await KINMU_DB.prepare(
            "DELETE FROM clients WHERE id = ?"
        ).bind(clientId).run();

        if (!success) {
            return c.html(`<div class="notification is-warning">クライアントの削除に失敗しました。クライアントが見つからない可能性があります。</div>`, 404);
        }

        // HTMX expects a successful response to remove the element.
        // Return an empty response with a 200 status.
        return c.body(null, 200);
    } catch (error: any) {
        console.error("Error deleting client:", error);
        return c.html(`<div class="notification is-danger">取引先の削除中にエラーが発生しました: ${esc(error.message)}</div>`, 500);
    }
});

app.get('/work-entries/new', async (c) => {
    const { KINMU_DB } = c.env;

    let clients: any[] = [];
    try {
        const { results } = await KINMU_DB.prepare("SELECT id, name FROM clients ORDER BY name ASC").all();
        clients = results || [];
    } catch (error: any) {
        console.error("Error fetching clients for new work entry form:", error);
        return c.html(`<div class="notification is-danger">取引先の取得中にエラーが発生しました: ${esc(error.message)}</div>`, 500);
    }

    const today = todayJst(); // YYYY-MM-DD (JST)

    return renderHtml(c, `
        <h2 class="title is-3">新規勤務時間登録</h2>
        <form hx-post="/work-entries" hx-target="#content" hx-push-url="true">
            <div class="field">
                <label class="label">取引先</label>
                <div class="control">
                    <div class="select is-fullwidth">
                        <select name="client_id" required>
                            <option value="">取引先を選択してください</option>
                            ${clients.map(client => `<option value="${client.id}">${esc(client.name)}</option>`).join('')}
                        </select>
                    </div>
                </div>
            </div>

            <div class="field">
                <label class="label">日付</label>
                <div class="control">
                    <input class="input" type="date" name="work_date" value="${today}" required>
                </div>
            </div>

            <div class="field is-grouped">
                <div class="field control is-expanded">
                    <label class="label">開始時間</label>
                    <input class="input" type="time" name="start_time" value="09:00" required>
                </div>
                <div class="field control is-expanded">
                    <label class="label">終了時間</label>
                    <input class="input" type="time" name="end_time" value="18:00" required>
                </div>
            </div>

            <div class="field">
                <label class="label">休憩時間 (時間)</label>
                <div class="control">
                    <input class="input" type="number" name="break_hours" step="0.5" min="0" value="1.0">
                </div>
            </div>

            <div class="field">
                <label class="label">作業内容 (任意)</label>
                <div class="control">
                    <textarea class="textarea" name="description" rows="3"></textarea>
                </div>
            </div>

            <div class="field is-grouped">
                <div class="control">
                    <button class="button is-link" type="submit">登録</button>
                </div>
                <div class="control">
                    <button class="button is-link is-light" hx-get="/work-entries" hx-target="#content" hx-push-url="true">キャンセル</button>
                </div>
            </div>
        </form>
    `, "新規勤務時間登録 - 勤務表アプリ");
});

app.post('/work-entries', async (c) => {
    const { KINMU_DB } = c.env;
    const body = await c.req.parseBody();

    const client_id = body.client_id as string;
    const work_date = body.work_date as string;
    const start_time = body.start_time as string;
    const end_time = body.end_time as string;
    const break_hours = parseFloat(body.break_hours as string);
    const description = body.description as string || null;

    if (!client_id || !isValidDate(work_date) || !isValidTime(start_time) || !isValidTime(end_time) || isNaN(break_hours) || break_hours < 0) {
        return c.html(`<div class="notification is-danger">入力データが無効です。全ての項目を正しく入力してください。</div>`, 400);
    }

    const id = crypto.randomUUID(); // Generate a unique ID

    try {
        await KINMU_DB.prepare(
            "INSERT INTO work_entries (id, client_id, work_date, start_time, end_time, break_hours, description) VALUES (?, ?, ?, ?, ?, ?, ?)"
        ).bind(id, client_id, work_date, start_time, end_time, break_hours, description).run();

        c.header('HX-Trigger', 'workEntryAdded'); // Optional: trigger a custom event
        return c.redirect('/work-entries', 303); // Redirect to the work entries list page
    } catch (error: any) {
        console.error("Error creating work entry:", error);
        return c.html(`<div class="notification is-danger">勤務時間の登録中にエラーが発生しました: ${esc(error.message)}</div>`, 500);
    }
});

app.get('/work-entries/:id/edit', async (c) => {
    const { KINMU_DB } = c.env;
    const workEntryId = c.req.param('id');

    if (!workEntryId) {
        return c.html(`<div class="notification is-danger">勤務時間IDが指定されていません。</div>`, 400);
    }

    let workEntry: any;
    try {
        workEntry = await KINMU_DB.prepare("SELECT * FROM work_entries WHERE id = ?").bind(workEntryId).first();
    } catch (error: any) {
        console.error("Error fetching work entry for edit:", error);
        return c.html(`<div class="notification is-danger">勤務時間の取得中にエラーが発生しました: ${esc(error.message)}</div>`, 500);
    }

    if (!workEntry) {
        return c.html(`<div class="notification is-warning">指定された勤務時間が見つかりません。</div>`, 404);
    }

    let clients: any[] = [];
    try {
        const { results } = await KINMU_DB.prepare("SELECT id, name FROM clients ORDER BY name ASC").all();
        clients = results || [];
    } catch (error: any) {
        console.error("Error fetching clients for edit work entry form:", error);
        return c.html(`<div class="notification is-danger">取引先の取得中にエラーが発生しました: ${esc(error.message)}</div>`, 500);
    }

    return renderHtml(c, `
        <h2 class="title is-3">勤務時間編集</h2>
        <form hx-put="/work-entries/${workEntry.id}" hx-target="#content" hx-push-url="true">
            <div class="field">
                <label class="label">取引先</label>
                <div class="control">
                    <div class="select is-fullwidth">
                        <select name="client_id" required>
                            <option value="">取引先を選択してください</option>
                            ${clients.map(client => `<option value="${client.id}" ${workEntry.client_id === client.id ? 'selected' : ''}>${esc(client.name)}</option>`).join('')}
                        </select>
                    </div>
                </div>
            </div>

            <div class="field">
                <label class="label">日付</label>
                <div class="control">
                    <input class="input" type="date" name="work_date" value="${esc(workEntry.work_date)}" required>
                </div>
            </div>

            <div class="field is-grouped">
                <div class="field control is-expanded">
                    <label class="label">開始時間</label>
                    <input class="input" type="time" name="start_time" value="${esc(workEntry.start_time)}" required>
                </div>
                <div class="field control is-expanded">
                    <label class="label">終了時間</label>
                    <input class="input" type="time" name="end_time" value="${esc(workEntry.end_time)}" required>
                </div>
            </div>

            <div class="field">
                <label class="label">休憩時間 (時間)</label>
                <div class="control">
                    <input class="input" type="number" name="break_hours" step="0.5" min="0" value="${workEntry.break_hours}">
                </div>
            </div>

            <div class="field">
                <label class="label">作業内容 (任意)</label>
                <div class="control">
                    <textarea class="textarea" name="description" rows="3">${esc(workEntry.description)}</textarea>
                </div>
            </div>

            <div class="field is-grouped">
                <div class="control">
                    <button class="button is-link" type="submit">更新</button>
                </div>
                <div class="control">
                    <button class="button is-link is-light" hx-get="/work-entries" hx-target="#content" hx-push-url="true">キャンセル</button>
                </div>
            </div>
        </form>
    `, "勤務時間編集 - 勤務表アプリ");
});

app.put('/work-entries/:id', async (c) => {
    const { KINMU_DB } = c.env;
    const workEntryId = c.req.param('id');
    const body = await c.req.parseBody();

    const client_id = body.client_id as string;
    const work_date = body.work_date as string;
    const start_time = body.start_time as string;
    const end_time = body.end_time as string;
    const break_hours = parseFloat(body.break_hours as string);
    const description = body.description as string || null;

    if (!workEntryId || !client_id || !isValidDate(work_date) || !isValidTime(start_time) || !isValidTime(end_time) || isNaN(break_hours) || break_hours < 0) {
        return c.html(`<div class="notification is-danger">入力データが無効です。全ての項目を正しく入力してください。</div>`, 400);
    }

    try {
        const { success } = await KINMU_DB.prepare(
            "UPDATE work_entries SET client_id = ?, work_date = ?, start_time = ?, end_time = ?, break_hours = ?, description = ? WHERE id = ?"
        ).bind(client_id, work_date, start_time, end_time, break_hours, description, workEntryId).run();

        if (!success) {
            return c.html(`<div class="notification is-warning">勤務時間の更新に失敗しました。勤務時間が見つからない可能性があります。</div>`, 404);
        }

        c.header('HX-Trigger', 'workEntryUpdated'); // Optional: trigger a custom event
        return c.redirect('/work-entries', 303); // Redirect to the work entries list page
    } catch (error: any) {
        console.error("Error updating work entry:", error);
        return c.html(`<div class="notification is-danger">勤務時間の更新中にエラーが発生しました: ${esc(error.message)}</div>`, 500);
    }
});

app.delete('/work-entries/:id', async (c) => {
    const { KINMU_DB } = c.env;
    const workEntryId = c.req.param('id');

    if (!workEntryId) {
        return c.html(`<div class="notification is-danger">勤務時間IDが指定されていません。</div>`, 400);
    }

    try {
        const { success } = await KINMU_DB.prepare(
            "DELETE FROM work_entries WHERE id = ?"
        ).bind(workEntryId).run();

        if (!success) {
            return c.html(`<div class="notification is-warning">勤務時間の削除に失敗しました。勤務時間が見つからない可能性があります。</div>`, 404);
        }

        // HTMX expects a successful response to remove the element.
        // Return an empty response with a 200 status.
        return c.body(null, 200);
    } catch (error: any) {
        console.error("Error deleting work entry:", error);
        return c.html(`<div class="notification is-danger">勤務時間の削除中にエラーが発生しました: ${esc(error.message)}</div>`, 500);
    }
});

app.get('/reports/billing', async (c) => {
    const { KINMU_DB } = c.env;
    const targetMonthStr = c.req.query('month') || ''; // YYYY-MM

    let targetDate = nowJst();
    if (targetMonthStr) {
        const [year, month] = targetMonthStr.split('-').map(Number);
        targetDate = new Date(year, month - 1, 1);
    }

    // 月の選択肢を作成（前後6ヶ月）
    const monthOptions = [];
    const now = nowJst();
    for (let i = -6; i <= 6; i++) {
        const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
        const val = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        const label = `${d.getFullYear()}年${d.getMonth() + 1}月`;
        const selected = val === (targetMonthStr || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`) ? 'selected' : '';
        monthOptions.push(`<option value="${val}" ${selected}>${label}</option>`);
    }

    // Fetch all clients
    let clients: any[] = [];
    try {
        const { results } = await KINMU_DB.prepare("SELECT * FROM clients ORDER BY name ASC").all();
        clients = results || [];
    } catch (error: any) {
        console.error("Error fetching clients for billing report:", error);
        return c.html(`<div class="notification is-danger">取引先の取得中にエラーが発生しました: ${esc(error.message)}</div>`, 500);
    }

    const billingReport: { clientName: string, periodText: string, totalHours: number, hourlyRate: number, totalAmount: number }[] = [];

    // Calculate total hours and amount for each client based on their billing cycle
    for (const client of clients) {
        const { startDate, endDate, periodText } = getBillingCycleDates(client.closing_day, targetDate);

        let clientWorkEntries: any[] = [];
        try {
            // Fetch work entries within the current billing cycle
            const { results } = await KINMU_DB.prepare(
                "SELECT start_time, end_time, break_hours FROM work_entries WHERE client_id = ? AND work_date >= ? AND work_date <= ?"
            ).bind(client.id, startDate, endDate).all();
            clientWorkEntries = results || [];
        } catch (error: any) {
            console.error(`Error fetching work entries for client ${client.name} (${startDate} to ${endDate}):`, error);
            // Continue to next client if error occurs for one
            continue;
        }

        let totalHours = 0;
        for (const entry of clientWorkEntries) {
            totalHours += calculateDuration(entry.start_time, entry.end_time, entry.break_hours);
        }

        const totalAmount = totalHours * client.hourly_rate;

        if (totalHours > 0) {
            billingReport.push({
                clientName: client.name,
                periodText: periodText,
                totalHours: totalHours,
                hourlyRate: client.hourly_rate,
                totalAmount: totalAmount,
            });
        }
    }

    const reportRows = billingReport.map(report => `
        <tr>
            <td>${esc(report.clientName)}</td>
            <td>${report.periodText}</td>
            <td>${report.totalHours.toFixed(2)}h</td>
            <td>${report.hourlyRate.toLocaleString()}円</td>
            <td>${report.totalAmount.toLocaleString()}円</td>
        </tr>
    `).join('');

    return renderHtml(c, `
        <h2 class="title is-3">請求レポート (締め日別)</h2>

        <div class="field is-horizontal mb-5">
            <div class="field-label is-normal">
                <label class="label">表示月を選択</label>
            </div>
            <div class="field-body">
                <div class="field">
                    <div class="control">
                        <div class="select">
                            <select name="month" hx-get="/reports/billing" hx-target="#content" hx-push-url="true">
                                ${monthOptions.join('')}
                            </select>
                        </div>
                    </div>
                </div>
            </div>
        </div>

        <div id="billing-report-table" class="mt-4">
            ${billingReport.length > 0 ? `
                <table class="table is-striped is-hoverable is-fullwidth">
                    <thead>
                        <tr>
                            <th>取引先名</th>
                            <th>請求期間</th>
                            <th>勤務時間合計</th>
                            <th>時給単価</th>
                            <th>請求金額</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${reportRows}
                    </tbody>
                </table>
            ` : `
                <div class="notification is-info">
                    指定された期間の請求情報がありません。
                </div>
            `}
        </div>
        <p class="mt-4">※ 各取引先に設定された締め日に基づいて期間内の勤務時間を集計しています。</p>
    `, "請求レポート - 勤務表アプリ");
});

app.get('/work-entries', async (c) => {
    const { KINMU_DB } = c.env;
    const selectedClientId = c.req.query('client_id_filter') || '';
    const now = nowJst();
    const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const selectedMonth = c.req.query('month_filter') || currentMonth; // デフォルトを現在月に設定

    // 月の選択肢を作成（前後12ヶ月）
    const monthOptions = [];
    for (let i = -12; i <= 2; i++) {
        const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
        const val = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        const label = `${d.getFullYear()}年${d.getMonth() + 1}月`;
        const selected = val === selectedMonth ? 'selected' : '';
        monthOptions.push(`<option value="${val}" ${selected}>${label}</option>`);
    }

    let clients: any[] = [];
    try {
        const { results } = await KINMU_DB.prepare("SELECT id, name FROM clients ORDER BY name ASC").all();
        clients = results || [];
    } catch (error: any) {
        console.error("Error fetching clients for work entries:", error);
        return c.html(`<div class="notification is-danger">取引先の取得中にエラーが発生しました: ${esc(error.message)}</div>`, 500);
    }

    let workEntries: any[] = [];
    try {
        let query = `
            SELECT
                we.id,
                we.client_id,
                c.name AS client_name,
                c.hourly_rate AS hourly_rate,
                we.work_date,
                we.start_time,
                we.end_time,
                we.break_hours,
                we.description
            FROM work_entries we
            JOIN clients c ON we.client_id = c.id
        `;
        const params: (string | number)[] = [];
        const whereClauses: string[] = [];

        if (selectedClientId) {
            whereClauses.push(`we.client_id = ?`);
            params.push(selectedClientId);
        }

        if (selectedMonth) {
            whereClauses.push(`we.work_date LIKE ?`);
            params.push(`${selectedMonth}-%`);
        }

        if (whereClauses.length > 0) {
            query += ` WHERE ${whereClauses.join(' AND ')}`;
        }

        query += ` ORDER BY we.work_date DESC, we.start_time DESC`;

        const { results } = await KINMU_DB.prepare(query).bind(...params).all();
        workEntries = results || [];
    } catch (error: any) {
        console.error("Error fetching work entries:", error);
        return c.html(`<div class="notification is-danger">勤務時間の取得中にエラーが発生しました: ${esc(error.message)}</div>`, 500);
    }

    let totalHours = 0;
    let totalAmount = 0;
    const workEntryRows = workEntries.map(entry => {
        const duration = calculateDuration(entry.start_time, entry.end_time, entry.break_hours);
        const amount = duration * (entry.hourly_rate || 0);
        totalHours += duration;
        totalAmount += amount;
        return `
            <tr>
                <td>${esc(entry.work_date)}</td>
                <td>${esc(entry.client_name)}</td>
                <td>${esc(entry.start_time)} - ${esc(entry.end_time)}</td>
                <td>${entry.break_hours}h</td>
                <td>${duration.toFixed(2)}h</td>
                <td>${Math.round(amount).toLocaleString()}円</td>
                <td>${esc(entry.description)}</td>
                <td>
                    <button class="button is-small is-info" hx-get="/work-entries/${entry.id}/edit" hx-target="#content" hx-push-url="true">編集</button>
                    <button class="button is-small is-danger ml-2" hx-delete="/work-entries/${entry.id}" hx-confirm="本当に削除しますか？" hx-target="closest tr" hx-swap="outerHTML settle:1s">削除</button>
                </td>
            </tr>
        `;
    }).join('');

    return renderHtml(c, `
        <h2 class="title is-3">勤務時間入力・一覧</h2>
        <div class="field is-grouped">
            <div class="control">
                <button class="button is-primary" hx-get="/work-entries/new" hx-target="#content" hx-push-url="true">新規勤務時間登録</button>
            </div>
            <div class="control">
                <div class="select">
                    <select name="month_filter" hx-get="/work-entries" hx-target="#content" hx-push-url="true" hx-include="[name='client_id_filter']">
                        <option value="">全ての期間</option>
                        ${monthOptions.join('')}
                    </select>
                </div>
            </div>
            <div class="control is-expanded">
                <div class="select is-fullwidth">
                    <select name="client_id_filter" hx-get="/work-entries" hx-target="#content" hx-push-url="true" hx-include="[name='month_filter']">
                        <option value="">全ての取引先</option>
                        ${clients.map(client => `<option value="${client.id}" ${client.id === selectedClientId ? 'selected' : ''}>${esc(client.name)}</option>`).join('')}
                    </select>
                </div>
            </div>
        </div>

        <div id="work-entry-list-container" class="mt-4">
            ${workEntries.length > 0 ? `
                <div class="notification is-primary is-light">
                    <strong>合計実働時間: ${totalHours.toFixed(2)}h</strong>
                    <span class="ml-4"><strong>合計金額: ${Math.round(totalAmount).toLocaleString()}円</strong></span>
                </div>
                <table class="table is-striped is-hoverable is-fullwidth">
                    <thead>
                        <tr>
                            <th>日付</th>
                            <th>取引先</th>
                            <th>時間帯</th>
                            <th>休憩</th>
                            <th>実働時間</th>
                            <th>金額</th>
                            <th>説明</th>
                            <th>アクション</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${workEntryRows}
                    </tbody>
                </table>
            ` : `
                <div class="notification is-info">
                    条件に一致する勤務時間が登録されていません。
                </div>
            `}
        </div>
    `, "勤務時間入力・一覧 - 勤務表アプリ");
});

export default app;
