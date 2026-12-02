import React from 'react';
import { Lock } from 'lucide-react';
import RoleStaffManagementPanel from '../components/RoleStaffManagementPanel';
import { Staff } from '../types';
import { Language } from '../locales';

export default function StaffPage({
  canManageStaff,
  currentUser,
  staff,
  onUpdateStaff,
  onAddStaff,
  addAuditLog,
  language,
  onSimulateSwitchUser
}: {
  canManageStaff: boolean;
  currentUser?: Staff;
  staff: Staff[];
  onUpdateStaff: (updatedStaff: Staff[]) => void;
  onAddStaff: (newS: Staff) => void;
  addAuditLog: (action: string, entityType: string, entityId: string, details: string) => void;
  language: Language;
  onSimulateSwitchUser: (staffId: string) => void;
}) {
  if (!canManageStaff) {
    return (
      <div className="flex flex-col items-center justify-center py-20 bg-white border border-gray-200 rounded-3xl p-8 text-center max-w-xl mx-auto shadow-sm">
        <div className="w-16 h-16 bg-red-50 text-red-500 rounded-2xl flex items-center justify-center mb-4">
          <Lock size={32} />
        </div>
        <h3 className="text-lg font-bold text-slate-800">Access Restricted</h3>
        <p className="text-xs text-slate-500 max-w-sm mt-2 leading-relaxed">
          You do not have the required <span className="font-bold text-red-650">Manage Staff</span> permission to administer employee profile roles or credentials.
        </p>
        <p className="text-[11px] text-indigo-550 font-semibold mt-4">
          Switch to &quot;Sneha R. (Admin)&quot; in the top right header to unlock.
        </p>
      </div>
    );
  }

  return (
    <RoleStaffManagementPanel
      staff={staff}
      currentUser={currentUser}
      onUpdateStaff={onUpdateStaff}
      onAddStaff={onAddStaff}
      addAuditLog={addAuditLog}
      language={language}
      onSimulateSwitchUser={onSimulateSwitchUser}
    />
  );
}
