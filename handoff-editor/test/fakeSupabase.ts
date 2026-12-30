interface Project {
  id: string;
  owner: string;
  name: string;
}
interface FileRow {
  project_id: string;
  path: string;
  content: string;
  version: number;
}

/** Just enough of Supabase for Handoff. The real privacy rules are in supabase/schema.sql; this only imitates them. */
export class FakeSupabase {
  users = new Map<string, { id: string; password: string; confirmed: boolean }>();
  projects: Project[] = [];
  files: FileRow[] = [];
  confirmEmails = true;
  gitHub = false;
  private next = 1;

  session(email: string) {
    const user = this.users.get(email)!;
    const part = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
    const exp = Math.floor(Date.now() / 1000) + 3600;
    return { access_token: `${part({ alg: "HS256", typ: "JWT" })}.${part({ sub: user.id, exp })}.c2ln`, token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: email, user: { id: user.id, email, aud: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "" } };
  }

  fetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(String(input));
    const reply = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    const body = init.body ? JSON.parse(String(init.body)) : {};
    const token = new Headers(init.headers).get("authorization")?.split(".")[1];
    const uid: string | undefined = token && JSON.parse(atob(token.replace(/-/g, "+").replace(/_/g, "/"))).sub;
    if (url.pathname.startsWith("/auth/v1/")) return this.auth(url, init.method ?? "GET", body, uid, reply);
    if (!uid) return reply({ message: "permission denied" }, 401);

    const table = url.pathname.split("/").at(-1)!;
    const mine = new Set(this.projects.filter((p) => p.owner === uid).map((p) => p.id));
    const match = (row: object) => [...url.searchParams].every(([key, value]) => !value.startsWith("eq.") || String((row as Record<string, unknown>)[key]) === value.slice(3));
    const projects = this.projects.filter((p) => mine.has(p.id) && match(p));
    const files = this.files.filter((f) => mine.has(f.project_id) && match(f));
    const taken = (f: { project_id: string; path: string }) => this.files.some((x) => x.project_id === f.project_id && x.path === f.path);
    if (init.method === "GET") {
      if (table === "projects") return reply([...projects].reverse().map(({ id, name }) => ({ id, name })));
      const offset = Number(url.searchParams.get("offset") ?? 0);
      return reply(files.sort((a, b) => (a.path < b.path ? -1 : 1)).slice(offset, offset + Math.min(1000, Number(url.searchParams.get("limit") ?? 1000))));
    }
    if (init.method === "POST" && table === "projects") {
      this.projects.push({ id: `p${this.next++}`, owner: uid, name: body.name });
      return reply([this.projects.at(-1)], 201);
    }
    if (init.method === "POST") {
      const rows = [body].flat();
      if (rows.some((r) => !mine.has(r.project_id))) return reply({ code: "42501", message: "row-level security" }, 403);
      if (rows.some(taken)) return reply({ code: "23505" }, 409);
      this.files.push(...rows.map((r) => ({ ...r, version: 1 })));
      return reply(rows, 201);
    }
    if (init.method === "PATCH") {
      if (body.path && files.some((f) => taken({ ...f, path: body.path }))) return reply({ code: "23505" }, 409);
      for (const file of files) Object.assign(file, body);
      return reply(files);
    }
    if (table === "projects") {
      this.projects = this.projects.filter((p) => !projects.includes(p));
      this.files = this.files.filter((f) => !projects.some((p) => p.id === f.project_id));
      return reply(projects);
    }
    this.files = this.files.filter((f) => !files.includes(f));
    return reply(files);
  };

  private auth(url: URL, method: string, body: any, uid: string | undefined, reply: (body: unknown, status?: number) => Response): Response {
    const known = this.users.get(body.email);
    switch (url.pathname.split("/").at(-1)) {
      case "settings":
        return reply({ external: { email: true, github: this.gitHub } });
      case "signup":
        if (!known) this.users.set(body.email, { id: `u${this.next++}`, password: body.password, confirmed: !this.confirmEmails });
        return reply(this.confirmEmails ? this.session(body.email).user : this.session(body.email));
      case "token":
        if (url.searchParams.get("grant_type") === "refresh_token") return reply(this.session(body.refresh_token));
        if (!known || known.password !== body.password) return reply({ code: "invalid_credentials", error_code: "invalid_credentials", msg: "Invalid login credentials" }, 400);
        if (!known.confirmed) return reply({ code: "email_not_confirmed", error_code: "email_not_confirmed", msg: "Email not confirmed" }, 400);
        return reply(this.session(body.email));
      case "user": {
        const [email, user] = [...this.users].find(([, u]) => u.id === uid)!;
        if (method === "PUT") user.password = body.password;
        return reply(this.session(email).user);
      }
      case "logout":
        return reply(null, 204);
      default:
        return reply({});
    }
  }
}
