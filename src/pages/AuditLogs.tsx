import React, { useState, useMemo } from 'react';
import {
  ClipboardList,
  Users,
  ShieldAlert,
  Search,
  Clock,
  BarChart3,
  ShieldCheck
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer
} from 'recharts';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table';
import { AuditLog } from '../types';
import { canViewAuditHistory } from '../rules/auditAccess';
import type { UserLike } from '../rules/permissions';
import { Language } from '../locales';
import { Clock as AppClock } from '../rules/clock';
import { normalizeRole } from '../rules/permissions';

export default function AuditLogsPage({ user, logs, language }: {
  user?: UserLike;
  logs: AuditLog[];
  language?: Language;
}) {
  if (!canViewAuditHistory(user)) return null;
  return <AuditHistory logs={logs} language={language} />;
}

function AuditHistory({
  logs,
  language = 'en'
}: {
  logs: AuditLog[];
  language?: Language;
}) {
  const [searchTerm, setSearchTerm] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [actionFilter, setActionFilter] = useState('all');

  const filteredLogs = useMemo(() => {
    return logs.filter(log => {
      const matchesSearch =
        log.action.toLowerCase().includes(searchTerm.toLowerCase()) ||
        log.details.toLowerCase().includes(searchTerm.toLowerCase()) ||
        log.id.toLowerCase().includes(searchTerm.toLowerCase()) ||
        (log.operatorName && log.operatorName.toLowerCase().includes(searchTerm.toLowerCase())) ||
        (log.operatorId && log.operatorId.toLowerCase().includes(searchTerm.toLowerCase()));

      const matchesRole =
        roleFilter === 'all' ||
        normalizeRole(log.operatorRole || '') === normalizeRole(roleFilter) ||
        (roleFilter === 'system' && !log.operatorId);

      const matchesAction =
        actionFilter === 'all' ||
        log.action.toLowerCase().includes(actionFilter.toLowerCase()) ||
        (log.entityType && log.entityType.toLowerCase().includes(actionFilter.toLowerCase()));

      return matchesSearch && matchesRole && matchesAction;
    });
  }, [logs, searchTerm, roleFilter, actionFilter]);

  const stats = useMemo(() => {
    let critical = 0;
    const operatorCounts: Record<string, number> = {};

    filteredLogs.forEach(log => {
      const act = log.action.toLowerCase();
      const det = log.details.toLowerCase();
      if (
        act.includes('recall') ||
        act.includes('quarantine') ||
        act.includes('revoke') ||
        det.includes('quarantined') ||
        act.includes('adjustment') ||
        act.includes('role')
      ) {
        critical++;
      }

      const opName = log.operatorName || 'System Automated';
      operatorCounts[opName] = (operatorCounts[opName] || 0) + 1;
    });

    let topOperator = 'None';
    let maxCount = 0;
    Object.entries(operatorCounts).forEach(([name, count]) => {
      if (count > maxCount) {
        maxCount = count;
        topOperator = name;
      }
    });

    return {
      total: filteredLogs.length,
      critical,
      topOperator: maxCount > 0 ? `${topOperator} (${maxCount} ops)` : 'None',
      operatorCounts
    };
  }, [filteredLogs]);

  const chartData = useMemo(() => {
    return Object.entries(stats.operatorCounts)
      .map(([name, count]) => ({
        name: name.replace(' (Admin)', '').replace(' R.', '.').split(' ')[0],
        Actions: count,
        fullName: name
      }))
      .sort((a, b) => b.Actions - a.Actions);
  }, [stats.operatorCounts]);

  const getRoleBadgeStyle = (role?: string) => {
    const canonical = normalizeRole(role || '');
    switch (canonical) {
      case 'admin':
        return 'bg-indigo-50 text-indigo-700 border-indigo-100';
      case 'inventory_manager':
        return 'bg-emerald-50 text-emerald-700 border-emerald-100';
      case 'billing_clerk':
        return 'bg-cyan-50 text-cyan-700 border-cyan-100';
      case 'production_supervisor':
        return 'bg-purple-50 text-purple-700 border-purple-100';
      case 'viewer':
        return 'bg-slate-100 text-slate-700 border-slate-200';
      default:
        return 'bg-gray-50 text-gray-500 border-gray-100';
    }
  };

  const getActionBadgeStyle = (action: string) => {
    const act = action.toLowerCase();
    if (act.includes('recall') || act.includes('quarantine') || act.includes('revoke')) {
      return 'bg-rose-50 text-rose-700 border-rose-100';
    }
    if (act.includes('adjustment') || act.includes('damage') || act.includes('correction')) {
      return 'bg-amber-50 text-amber-700 border-amber-100';
    }
    if (act.includes('onboard') || act.includes('permissions') || act.includes('role')) {
      return 'bg-purple-50 text-purple-700 border-purple-100';
    }
    if (act.includes('create') || act.includes('add') || act.includes('order')) {
      return 'bg-indigo-50 text-indigo-700 border-indigo-100';
    }
    return 'bg-blue-50 text-blue-700 border-blue-100';
  };

  return (
    <div className="space-y-6 text-[#1A1A1A]">
      <div className="inv-metric-band grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-white border border-gray-200 rounded-2xl p-4 shadow-sm flex items-center justify-between">
          <div>
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">{language === 'ta' ? 'மொத்த தணிக்கை பதிவுகள்' : 'Total Trace Logs'}</p>
            <h4 className="text-2xl font-black mt-1 text-slate-800">{stats.total} <span className="text-xs font-normal text-slate-400">{language === 'ta' ? 'செயல்கள்' : 'actions'}</span></h4>
            <p className="text-[10px] text-slate-500 mt-1">{language === 'ta' ? 'செயலில் உள்ள வடிகட்டிகளின் கீழ்' : 'Found under active filters'}</p>
          </div>
          <div className="p-3 bg-indigo-50 text-indigo-600 rounded-xl">
            <ClipboardList size={22} />
          </div>
        </div>

        <div className="bg-white border border-gray-200 rounded-2xl p-4 shadow-sm flex items-center justify-between">
          <div>
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">{language === 'ta' ? 'மிகவும் செயலில் உள்ள ஊழியர்' : 'Top Active Employee'}</p>
            <h4 className="text-lg font-bold mt-1 text-slate-800 truncate max-w-[200px]" title={stats.topOperator}>{stats.topOperator}</h4>
            <p className="text-[10px] text-slate-500 mt-1">{language === 'ta' ? 'அதிகபட்ச செயல்களை முடித்துள்ளார்' : 'Completed highest actions count'}</p>
          </div>
          <div className="p-3 bg-emerald-50 text-emerald-600 rounded-xl">
            <Users size={22} />
          </div>
        </div>

        <div className="bg-white border border-gray-200 rounded-2xl p-4 shadow-sm flex items-center justify-between">
          <div>
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">{language === 'ta' ? 'பாதுகாப்பு மற்றும் முக்கியமான நிகழ்வுகள்' : 'Security & Critical Events'}</p>
            <h4 className="text-2xl font-black mt-1 text-red-600">{stats.critical} <span className="text-xs font-normal text-slate-400">{language === 'ta' ? 'தணிக்கைகள்' : 'audits'}</span></h4>
            <p className="text-[10px] text-slate-500 mt-1">{language === 'ta' ? 'திரும்பப் பெறுதல், அனுமதி மாற்றங்கள்' : 'Recalls, role reassignments & adjustments'}</p>
          </div>
          <div className="p-3 bg-red-50 text-red-500 rounded-xl">
            <ShieldAlert size={22} />
          </div>
        </div>
      </div>

      <Card className="shadow-sm border-gray-200 bg-white">
        <CardContent className="p-4 flex flex-col md:flex-row gap-3 items-center">
          <div className="relative flex-1 w-full">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-gray-400" />
            <Input
              placeholder="Search by Action, Employee Name, Audit ID or details..."
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              className="pl-9 bg-slate-50/50 border-gray-200 rounded-xl text-xs h-9"
            />
          </div>

          <div className="flex gap-2 w-full md:w-auto">
            <select
              className="h-9 text-xs font-semibold rounded-xl border border-gray-200 bg-white text-slate-700 px-3 py-1 cursor-pointer"
              value={roleFilter}
              onChange={e => setRoleFilter(e.target.value)}
            >
              <option value="all">🛡️ All Security Clearances</option>
              <option value="admin">Admin Level</option>
              <option value="inventory_manager">Inventory Manager</option>
              <option value="billing_clerk">Billing Clerk</option>
              <option value="production_supervisor">Production Supervisor</option>
              <option value="viewer">Staff Viewer</option>
              <option value="system">System Automated</option>
            </select>

            <select
              className="h-9 text-xs font-semibold rounded-xl border border-gray-200 bg-white text-slate-700 px-3 py-1 cursor-pointer"
              value={actionFilter}
              onChange={e => setActionFilter(e.target.value)}
            >
              <option value="all">⚡ All Action Categories</option>
              <option value="recall">Product Recalls</option>
              <option value="adjustment">Stock Adjustments</option>
              <option value="staff">Staff/Role Management</option>
              <option value="order">Sales & Purchase</option>
            </select>
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="shadow-sm border-gray-200 lg:col-span-2 bg-white">
          <CardHeader className="pb-3 border-b border-gray-50">
            <CardTitle className="text-sm font-bold text-slate-800 flex items-center gap-2">
              <Clock className="w-4 h-4 text-indigo-600" />
              Chronological Employee Activity Stream
            </CardTitle>
            <CardDescription className="text-xs">
              Continuous live history of operations completed by registered employees (Timezone: {AppClock.getBusinessTimezone()}).
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {filteredLogs.length === 0 ? (
              <div className="text-center py-16 text-gray-400">
                <p className="font-medium text-xs">No matching action logs found</p>
                <p className="text-[10px] text-gray-400 mt-1">Try broadening your search keywords or resetting filters.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader className="bg-slate-50">
                    <TableRow>
                      <TableHead className="font-bold text-[10px] text-slate-600 uppercase tracking-wider py-2">Timestamp</TableHead>
                      <TableHead className="font-bold text-[10px] text-slate-600 uppercase tracking-wider">Employee / Role</TableHead>
                      <TableHead className="font-bold text-[10px] text-slate-600 uppercase tracking-wider">Operation / ID</TableHead>
                      <TableHead className="font-bold text-[10px] text-slate-600 uppercase tracking-wider">Details</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredLogs.map(log => {
                      const operatorInitials = log.operatorName
                        ? log.operatorName.split(' ').map(n => n[0]).join('')
                        : 'SYS';

                      return (
                        <TableRow key={log.id} className="hover:bg-slate-50/50 align-top">
                          <TableCell className="py-4 text-[10px] font-medium text-slate-400 font-mono w-24">
                            {AppClock.formatDisplayDate(log.timestamp, { month: 'short', day: 'numeric' })}
                            <div className="text-[9px] mt-0.5">{AppClock.formatDisplayTime(log.timestamp)}</div>
                          </TableCell>

                          <TableCell className="py-4 w-44">
                            <div className="flex items-center gap-2">
                              <div className={`w-7 h-7 rounded-lg text-[10px] font-bold flex items-center justify-center border ${
                                log.operatorId ? 'bg-indigo-55 bg-indigo-50 border-indigo-100 text-indigo-600' : 'bg-slate-50 border-slate-100 text-slate-500'
                              }`}>
                                {operatorInitials}
                              </div>
                              <div>
                                <div className="font-bold text-xs text-slate-800 leading-tight">
                                  {log.operatorName || 'System Service'}
                                </div>
                                <div className="text-[9px] text-slate-400 font-mono mt-0.5">
                                  {log.operatorId || 'AUTOMATED'}
                                </div>
                                {log.operatorRole && (
                                  <Badge className={`text-[8px] font-bold tracking-widest uppercase border mt-1 px-1.5 py-0.5 pointer-events-none rounded-md ${getRoleBadgeStyle(log.operatorRole)}`}>
                                    {log.operatorRole.replace('_', ' ')}
                                  </Badge>
                                )}
                              </div>
                            </div>
                          </TableCell>

                          <TableCell className="py-4 w-44">
                            <Badge className={`text-[9px] font-bold border rounded-lg px-2 py-0.5 pointer-events-none ${getActionBadgeStyle(log.action)}`}>
                              {log.action}
                            </Badge>
                            <div className="text-[9px] text-indigo-600 font-bold font-mono mt-1.5">
                              {log.entityType}: {log.entityId}
                            </div>
                          </TableCell>

                          <TableCell className="py-4">
                            <p className="text-xs text-slate-600 font-medium leading-relaxed">
                              {log.details}
                            </p>
                            <span className="text-[9px] font-mono text-gray-300 block mt-1.5">Log ID: {log.id}</span>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>

        <div className="space-y-6 lg:col-span-1">
          <Card className="shadow-sm border-gray-200 bg-white">
            <CardHeader className="pb-2">
              <CardTitle className="text-xs font-bold text-slate-850 uppercase tracking-wider flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-indigo-600" />
                Active Actions by Employee
              </CardTitle>
              <CardDescription className="text-[10px]">
                Distribution of operations matching current criteria.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {chartData.length === 0 ? (
                <div className="py-12 text-center text-xs text-gray-400">No chart data matching search filters.</div>
              ) : (
                <div className="space-y-4">
                  <div className="h-48 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={chartData} margin={{ left: 4, right: 5, top: 5, bottom: 5 }}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#F1F5F9" />
                        <XAxis dataKey="name" style={{ fontSize: '9px', fontWeight: 'bold' }} stroke="#94A3B8" />
                        <YAxis tickLine={false} style={{ fontSize: '9px' }} width={25} stroke="#94A3B8" />
                        <Tooltip
                          cursor={{ fill: '#F8FAFC' }}
                          content={({ active, payload }) => {
                            if (active && payload && payload.length) {
                              const item = payload[0].payload;
                              return (
                                <div className="bg-slate-800 text-white p-2 rounded-lg text-[10px] shadow-lg border border-slate-700">
                                  <p className="font-bold">{item.fullName}</p>
                                  <p className="mt-0.5">{item.Actions} actions recorded</p>
                                </div>
                              );
                            }
                            return null;
                          }}
                        />
                        <Bar dataKey="Actions" fill="#4F46E5" radius={[4, 4, 0, 0]} barSize={20} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>

                  <div className="space-y-2 border-t border-gray-100 pt-3">
                    <h5 className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Activity Rankings</h5>
                    {chartData.map((item, idx) => (
                      <div key={item.fullName} className="flex justify-between items-center text-xs py-1">
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-bold text-gray-300 w-4">#{idx + 1}</span>
                          <span className="font-bold text-slate-700">{item.fullName}</span>
                        </div>
                        <Badge className="bg-slate-100 hover:bg-slate-100 text-slate-800 text-[10px] font-bold py-0 rounded">
                          {item.Actions} ops
                        </Badge>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          <div className="bg-indigo-50/50 border border-indigo-100 rounded-2xl p-4 text-xs space-y-2">
            <h5 className="font-bold text-indigo-900 flex items-center gap-1.5 text-xs">
              <ShieldCheck className="w-4 h-4 text-indigo-600" />
              Organizational Integrity Guide
            </h5>
            <p className="text-[11px] text-indigo-800 leading-relaxed">
              Every sensitive inventory modification (damage report, stock write-off, or raw ingredients lot quarantine) is instantly stamped with the logged employee&apos;s context.
            </p>
            <p className="text-[11px] text-indigo-850 leading-relaxed font-semibold">
              Tip: Switch roles using the profile switcher in the top right to log activities under different employee accounts!
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
