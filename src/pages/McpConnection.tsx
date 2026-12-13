import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Activity, Clipboard, Database, Network, RefreshCw, Settings2, ShieldCheck, Terminal } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import type { HealthState, MonitoredTool, MonitorStatus } from '../../mcp-supabase/monitor-contract';
import { claudeConfig } from '../features/mcp/claudeSetup';
import {
  fetchMonitorStatus, filterTools, isLocalMonitorOrigin, localDashboard, MonitorRequestError, pairingPath, type MonitorProblem
} from '../features/mcp/monitorApi';

const healthLabel: Record<HealthState, string> = {
  connected: 'Connected', disconnected: 'Disconnected', connecting: 'Connecting',
  error: 'Error', 'not-configured': 'Not configured', unknown: 'Unknown'
};
const availabilityLabels: Record<MonitoredTool['availability'], string> = {
  available: 'Available', 'permission-denied': 'Permission denied', unverified: 'Unverified',
  disabled: 'Disabled', unsupported: 'Unsupported'
};
const problems: Record<MonitorProblem, string> = {
  unavailable: 'Monitoring unavailable. Start the local agent and open InvPredict from its loopback address.',
  authentication: 'The local monitoring session is missing or expired. Pair this browser with the agent.',
  forbidden: 'The agent rejected this request’s origin. Open InvPredict from the agent’s loopback address.',
  timeout: 'The monitoring check timed out. Refresh to retry.',
  'rate-limit': 'The agent is receiving too many requests. Status will refresh automatically.',
  incompatible: 'The monitoring response is incompatible. Rebuild and restart the agent.'
};
const selectClass = 'h-9 w-full rounded-lg border border-slate-300 bg-white px-2 text-sm focus-visible:outline-2 focus-visible:outline-blue-600';
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });

function time(value?: string | null) {
  const timestamp = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(timestamp) ? <time dateTime={value ?? undefined}>{dateTime.format(timestamp)}</time> : 'Unknown';
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <div className="min-w-0"><dt className="text-xs font-semibold text-slate-600">{label}</dt>
    <dd className="mt-1 wrap-anywhere text-sm text-slate-900">{children}</dd></div>;
}

function Signal({ label, value }: { label: string; value: HealthState }) {
  const color = value === 'connected' ? 'bg-emerald-100 text-emerald-900'
    : value === 'error' || value === 'disconnected' ? 'bg-rose-100 text-rose-900'
    : value === 'connecting' ? 'bg-blue-100 text-blue-900' : 'bg-slate-100 text-slate-700';
  return <div className="rounded-xl border border-slate-200 p-3">
    <dt className="mb-2 text-sm font-medium text-slate-800">{label}</dt>
    <dd><Badge className={color}>{healthLabel[value]}</Badge></dd>
  </div>;
}

function Catalogue({ status }: { status: MonitorStatus | null }) {
  const [search, setSearch] = useState('');
  const [type, setType] = useState('all');
  const [availability, setAvailability] = useState('all');
  const visible = filterTools(status?.tools ?? [], search, type, availability);
  return <Card>
    <CardHeader>
      <h2 className="flex items-center gap-2 text-base font-semibold"><Network size={18} aria-hidden="true" /> Tool catalogue</h2>
      <CardDescription>{status?.registeredCount == null ? 'Registered count unverified' : status.registeredCount + ' registered'}</CardDescription>
    </CardHeader>
    <CardContent className="grid gap-4">
      <div className="grid gap-3 sm:grid-cols-[minmax(12rem,2fr)_1fr_1fr]">
        <label className="grid gap-1 text-sm">Search tools
          <Input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Name or description" />
        </label>
        <div className="grid gap-1 text-sm">
          <label htmlFor="mcp-tool-type">Type</label>
          <select id="mcp-tool-type" value={type} className={selectClass} onChange={event => setType(event.target.value)}>
            <option value="all">All types</option><option value="read-only">Read-only</option><option value="write">Write</option>
          </select>
        </div>
        <div className="grid gap-1 text-sm">
          <label htmlFor="mcp-tool-availability">Availability</label>
          <select id="mcp-tool-availability" value={availability} className={selectClass} onChange={event => setAvailability(event.target.value)}>
            <option value="all">All states</option>
            {Object.entries(availabilityLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
      </div>
      {visible.length === 0 && <p className="text-sm text-slate-600">{status ? 'No tools match the selected filters.' : 'Pair the monitoring agent to load the catalogue.'}</p>}
      {(['read-only', 'write'] as const).map(classification => {
        const group = visible.filter(tool => tool.classification === classification);
        return group.length > 0 && <section key={classification} className="grid gap-2">
          <h3 className="text-sm font-semibold text-slate-800">{classification === 'read-only' ? 'Read-only tools' : 'Write tools'}</h3>
          {group.map(tool => <details key={tool.name} className="min-w-0 rounded-xl border border-slate-200 px-3 py-2">
            <summary className="cursor-pointer space-y-1 text-sm">
              <code className="mr-3 wrap-anywhere text-slate-950">{tool.name}</code>
              <span className="inline-flex flex-wrap gap-1">
                <Badge variant="outline">{tool.registration === 'registered' ? 'Registered' : 'Unregistered'}</Badge>
                <Badge className={tool.availability === 'available' ? 'bg-emerald-100 text-emerald-900' : 'bg-violet-100 text-violet-900'}>
                  {availabilityLabels[tool.availability]}
                </Badge>
              </span>
            </summary>
            <div className="grid gap-2 pt-3 text-sm text-slate-700">
              <p>{tool.description}</p>
              {tool.reason && <p>{tool.reason}</p>}
              <dl className="grid gap-2 sm:grid-cols-2">
                <Field label="Staff permission">{tool.permission ?? 'Unknown'}</Field>
                {tool.rpc && <Field label="Existing database RPC"><code>{tool.rpc}</code></Field>}
              </dl>
            </div>
          </details>)}
        </section>;
      })}
    </CardContent>
  </Card>;
}

function Security({ status }: { status: MonitorStatus | null }) {
  const auth = status?.authentication === 'staff-session' ? 'Supabase staff session verified'
    : status?.authentication === 'not-configured' ? 'Not configured' : 'Unknown';
  return <Card>
    <CardHeader><h2 className="flex items-center gap-2 text-base font-semibold"><ShieldCheck size={18} aria-hidden="true" />
      Security and permissions</h2></CardHeader>
    <CardContent>
      <dl className="grid gap-3 sm:grid-cols-2">
        <Field label="Authentication">{auth}</Field>
        <Field label="Read-only mode">{status?.readOnly === true ? 'Verified' : 'Unknown'}</Field>
        <Field label="Write tools">{status?.writeEnabled === false ? 'Disabled by server' : 'Unknown'}</Field>
        <Field label="Staff permissions">Tool access uses the connected staff account. See each tool for its requirement.</Field>
        <Field label="Supabase row-level security">Staff-scoped queries. Deployed policy enforcement is unverified by this health check.</Field>
        <Field label="Approval requirements">Maker-checker approval and replay protection block MCP write registration.</Field>
        <Field label="Audit and telemetry">The activity journal records MCP tool outcomes. Database transaction auditing is unverified here.</Field>
        <Field label="Credential protection">Supabase credentials stay in the local server. Monitoring uses a browser-managed HTTP-only session.</Field>
      </dl>
    </CardContent>
  </Card>;
}

function Setup({ target }: { target: RefObject<HTMLElement> }) {
  const [copy, setCopy] = useState('');
  async function copyConfig() {
    try {
      await navigator.clipboard.writeText(claudeConfig);
      setCopy('Configuration copied.');
    } catch {
      setCopy('Clipboard unavailable. Select and copy the configuration below.');
    }
  }
  return <section ref={target} tabIndex={-1}>
    <Card>
      <CardHeader><h2 className="flex items-center gap-2 text-base font-semibold"><Terminal size={18} aria-hidden="true" />
        Claude Desktop and local setup</h2></CardHeader>
      <CardContent className="grid gap-3 text-sm text-slate-700">
        <ol className="list-decimal space-y-2 pl-5">
          <li>Install Node.js 22.12 or newer. Run <code>npm ci</code> and <code>npm run build</code> in InvPredict and in <code>mcp-supabase</code>.</li>
          <li>Copy <code>mcp-supabase/.env.example</code> to a private environment file. Enter the Supabase project URL, publishable or anon key, and the chosen staff account. Keep the mode set to read-only.</li>
          <li>From the InvPredict folder, start the monitor with <code className="break-all">node --env-file=&lt;private-env-path&gt; mcp-supabase/dist/monitor.mjs</code>. It starts its own stdio server process.</li>
          <li>In Claude Desktop, open its developer configuration and add the entry below to <code>mcpServers</code>. Replace all example paths with absolute paths and restart Claude Desktop.</li>
        </ol>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={copyConfig}><Clipboard aria-hidden="true" /> Copy configuration</Button>
          <span role="status">{copy}</span>
        </div>
        <pre className="max-w-full overflow-x-auto rounded-lg bg-slate-950 p-3 text-xs text-slate-100"><code>{claudeConfig}</code></pre>
        <p>Check Node and file paths if the server does not start. For Supabase errors, verify the project URL, staff account and deployed schema. In Claude Desktop, check the tool list for <code>invpredict-supabase</code>.</p>
      </CardContent>
    </Card>
  </section>;
}

function Diagnostics({ status, target }: { status: MonitorStatus | null; target: RefObject<HTMLElement> }) {
  return <section ref={target} tabIndex={-1}>
    <Card>
      <CardHeader><h2 className="flex items-center gap-2 text-base font-semibold"><Activity size={18} aria-hidden="true" />
        Activity and diagnostics</h2></CardHeader>
      <CardContent className="grid gap-4 text-sm text-slate-700">
        <div>
          <h3 className="font-semibold text-slate-900">Recent tool operations</h3>
          {status?.activity.length ? <ul className="mt-2 divide-y divide-slate-200">
            {status.activity.map((event, index) => <li key={event.time + event.tool + index} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
              <code className="wrap-anywhere">{event.tool}</code>
              <Badge variant="outline">{event.outcome === 'success' ? 'Succeeded' : 'Failed'}</Badge>
              {event.code && <span>{event.code}</span>}{time(event.time)}
            </li>)}
          </ul> : <p className="mt-1">{!status || status.journal === 'unavailable' ? 'Activity unavailable.' : 'No tool operations recorded in the last 24 hours.'}</p>}
        </div>
        <div>
          <h3 className="font-semibold text-slate-900">Connection and protocol failures</h3>
          {status?.failures.length ? <ul className="mt-2 divide-y divide-slate-200">
            {status.failures.map((failure, index) => <li key={failure.at + failure.code + index} className="py-2">
              <div>{failure.message}</div><span className="text-xs">{failure.code} · {time(failure.at)}</span>
            </li>)}
          </ul> : <p className="mt-1">{status ? 'No failures recorded by this agent.' : 'Diagnostics unavailable.'}</p>}
        </div>
      </CardContent>
    </Card>
  </section>;
}

export default function McpConnection() {
  const local = typeof location !== 'undefined' && isLocalMonitorOrigin(location);
  const [status, setStatus] = useState<MonitorStatus | null>(null);
  const [problem, setProblem] = useState<MonitorProblem>();
  const [loading, setLoading] = useState(local);
  const request = useRef<AbortController | null>(null);
  const setup = useRef<HTMLElement>(null);
  const diagnostics = useRef<HTMLElement>(null);

  const refresh = useCallback(async (fresh: boolean, interactive = false) => {
    if (!local) return;
    if (request.current) {
      if (!fresh) return;
      request.current.abort();
    }
    const controller = new AbortController();
    request.current = controller;
    if (interactive) setLoading(true);
    try {
      const next = await fetchMonitorStatus(fresh, controller.signal);
      if (!controller.signal.aborted) {
        setStatus(next);
        setProblem(undefined);
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setStatus(null);
        setProblem(error instanceof MonitorRequestError ? error.problem : 'unavailable');
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        setLoading(false);
      }
    }
  }, [local]);

  useEffect(() => {
    if (!local) return;
    void refresh(false);
    const poll = window.setInterval(() => { void refresh(false); }, 7_000);
    return () => { window.clearInterval(poll); request.current?.abort(); request.current = null; };
  }, [local, refresh]);

  function show(target: HTMLElement | null) {
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'start' });
  }

  const checking = loading ? 'connecting' : 'unknown';
  const uptime = status?.uptimeSeconds;
  return <div className="grid gap-4">
    <Card>
      <CardHeader>
        <h2 className="flex items-center gap-2 text-base font-semibold"><Database size={18} aria-hidden="true" /> Connection overview</h2>
        <CardDescription>Local Supabase MCP process and protocol checks</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="flex flex-wrap gap-2">
          <Button disabled={!local || loading} onClick={() => { void refresh(false, true); }}><RefreshCw aria-hidden="true" /> Refresh status</Button>
          <Button variant="outline" disabled={!local || loading} onClick={() => { void refresh(true, true); }}>Run health check</Button>
          <Button variant="outline" onClick={() => show(diagnostics.current)}>View diagnostics</Button>
          <Button variant="outline" onClick={() => show(setup.current)}><Settings2 aria-hidden="true" /> View server setup</Button>
        </div>
        {!local && <p className="rounded-lg bg-violet-50 p-3 text-sm text-violet-900">Monitoring is available from the local agent’s copy of InvPredict. <a className="font-semibold underline" href={localDashboard}>Open local dashboard</a></p>}
        {problem && <div role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
          {problems[problem]} {problem === 'authentication' && <a className="font-semibold underline" href={pairingPath}>Pair this browser</a>}
        </div>}
        {loading && <p role="status" className="text-sm text-slate-600">Checking connection…</p>}
        <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
          <Signal label="Server process" value={status?.process ?? checking} />
          <Signal label="MCP protocol" value={status?.protocol ?? checking} />
          <Signal label="Supabase connection" value={status?.supabase ?? checking} />
          <Signal label="Claude Desktop session" value={status?.claudeDesktop ?? 'unknown'} />
        </dl>
        <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Server name">{status?.server?.name ?? 'Unknown'}</Field>
          <Field label="Server version">{status?.server?.version ?? 'Unknown'}</Field>
          <Field label="Transport">{status?.transport ?? 'Unknown'}</Field>
          <Field label="Last successful health check">{time(status?.lastSuccess)}</Field>
          <Field label="Latest check">{time(status?.checkedAt)}</Field>
          <Field label="Process uptime">{uptime == null ? 'Unknown' : Math.floor(uptime / 60) + 'm ' + uptime % 60 + 's'}</Field>
          <Field label="Last connection error">{status?.lastError ? <>{status.lastError.message} {time(status.lastError.at)}</>
            : status ? 'None recorded' : 'Unknown'}</Field>
        </dl>
      </CardContent>
    </Card>
    <Catalogue status={status} />
    <Security status={status} />
    <Diagnostics status={status} target={diagnostics} />
    <Setup target={setup} />
  </div>;
}
