import React, { useMemo, useState } from 'react';
import { Check, Copy, Eye, EyeOff, KeyRound, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import {
  createTeacherRecord,
  deleteTeacherRecord,
  resetTeacherPassword,
  updateTeacherProfile,
} from '../services/firestoreAdmin';
import type { TeacherRecord, TimetableSlotRecord } from '../types/focusguard';
import { generateStrongPassword, normalizeIdentifier } from '../utils/crypto';

interface TeacherManagerViewProps {
  teachers: TeacherRecord[];
  timetableSlots: TimetableSlotRecord[];
  loading: boolean;
  onNotify: (type: 'success' | 'error', message: string) => void;
  openAddSignal: number;
}

export function TeacherManagerView({
  teachers,
  timetableSlots,
  loading,
  onNotify,
  openAddSignal,
}: TeacherManagerViewProps) {
  const [search, setSearch] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState<string>('ALL');

  const [modalMode, setModalMode] = useState<'add' | 'edit' | 'reset_pw' | 'delete' | null>(null);
  const [activeTeacher, setActiveTeacher] = useState<TeacherRecord | null>(null);

  const [formTeacherId, setFormTeacherId] = useState('');
  const [formName, setFormName] = useState('');
  const [formDepartment, setFormDepartment] = useState('');
  const [formPassword, setFormPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [copiedPw, setCopiedPw] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  React.useEffect(() => {
    if (openAddSignal > 0) {
      openAddModal();
    }
  }, [openAddSignal]);

  const departments = useMemo(() => {
    const set = new Set<string>();
    for (const t of teachers) {
      if (t.department) set.add(t.department);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [teachers]);

  const slotsByTeacher = useMemo(() => {
    const map = new Map<string, TimetableSlotRecord[]>();
    for (const slot of timetableSlots) {
      const list = map.get(slot.teacherId) ?? [];
      list.push(slot);
      map.set(slot.teacherId, list);
    }
    return map;
  }, [timetableSlots]);

  const filteredTeachers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return teachers
      .filter((t) => {
        if (departmentFilter !== 'ALL' && t.department !== departmentFilter) return false;
        if (q) {
          const assignedSlots = slotsByTeacher.get(t.teacherId) ?? [];
          const matchesDivision = assignedSlots.some((slot) => {
            const divLabel = `division ${slot.division}`.toLowerCase();
            const divShort = `div ${slot.division}`.toLowerCase();
            return (
              slot.division.toLowerCase() === q ||
              divLabel.includes(q) ||
              divShort.includes(q)
            );
          });
          const matchesText =
            t.teacherId.toLowerCase().includes(q) ||
            t.name.toLowerCase().includes(q) ||
            t.department.toLowerCase().includes(q);
          if (!matchesText && !matchesDivision) return false;
        }
        return true;
      })
      .sort((a, b) => a.teacherId.localeCompare(b.teacherId));
  }, [teachers, search, departmentFilter, slotsByTeacher]);

  const openAddModal = () => {
    setActiveTeacher(null);
    setFormTeacherId('');
    setFormName('');
    setFormDepartment('');
    setFormPassword(generateStrongPassword(10));
    setShowPassword(true);
    setModalMode('add');
  };

  const openEditModal = (teacher: TeacherRecord) => {
    setActiveTeacher(teacher);
    setFormTeacherId(teacher.teacherId);
    setFormName(teacher.name);
    setFormDepartment(teacher.department);
    setModalMode('edit');
  };

  const openResetPwModal = (teacher: TeacherRecord) => {
    setActiveTeacher(teacher);
    setFormPassword(generateStrongPassword(10));
    setShowPassword(true);
    setModalMode('reset_pw');
  };

  const openDeleteModal = (teacher: TeacherRecord) => {
    setActiveTeacher(teacher);
    setModalMode('delete');
  };

  const closeModal = () => {
    if (submitting) return;
    setModalMode(null);
    setActiveTeacher(null);
  };

  const handleCopyPassword = async () => {
    if (!formPassword) return;
    try {
      await navigator.clipboard.writeText(formPassword);
      setCopiedPw(true);
      setTimeout(() => setCopiedPw(false), 1500);
    } catch {
      onNotify('error', 'Clipboard copy failed.');
    }
  };

  const handleSubmitAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const normalizedId = normalizeIdentifier(formTeacherId);
      await createTeacherRecord({
        teacherId: normalizedId,
        name: formName,
        department: formDepartment,
        password: formPassword,
      });
      onNotify('success', `Teacher ${normalizedId} (${formName}) created.`);
      setModalMode(null);
    } catch (error) {
      onNotify('error', error instanceof Error ? error.message : 'Unable to create teacher.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTeacher) return;
    setSubmitting(true);
    try {
      const linked = slotsByTeacher.get(activeTeacher.teacherId) ?? [];
      await updateTeacherProfile(
        activeTeacher.teacherId,
        { name: formName, department: formDepartment },
        linked
      );
      onNotify('success', `Updated teacher ${activeTeacher.teacherId} (${formName}).`);
      setModalMode(null);
    } catch (error) {
      onNotify('error', error instanceof Error ? error.message : 'Unable to update teacher.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitResetPw = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTeacher) return;
    setSubmitting(true);
    try {
      await resetTeacherPassword(activeTeacher.teacherId, formPassword);
      onNotify('success', `Password reset applied for ${activeTeacher.teacherId}.`);
      setModalMode(null);
    } catch (error) {
      onNotify('error', error instanceof Error ? error.message : 'Unable to reset password.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!activeTeacher) return;
    setSubmitting(true);
    try {
      const linkedIds = (slotsByTeacher.get(activeTeacher.teacherId) ?? []).map((s) => s.id);
      await deleteTeacherRecord(activeTeacher.teacherId, linkedIds);
      onNotify(
        'success',
        linkedIds.length > 0
          ? `Deleted ${activeTeacher.teacherId} and cleared ${linkedIds.length} assigned timetable slot(s).`
          : `Deleted teacher login ${activeTeacher.teacherId}.`
      );
      setModalMode(null);
    } catch (error) {
      onNotify('error', error instanceof Error ? error.message : 'Unable to delete teacher.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-neutral-500 dark:text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              aria-label="Search teachers by ID, name, department, or division"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search Teacher ID, name, or division..."
              className="pl-9 pr-8 py-2 text-sm bg-neutral-50 dark:bg-black text-black dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-500 border border-neutral-300 dark:border-neutral-700 rounded-lg w-72 focus:bg-white dark:focus:bg-black focus:border-black dark:focus:border-white"
            />
            {search && (
              <button
                type="button"
                aria-label="Clear teacher search"
                onClick={() => setSearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <select
            aria-label="Filter by department"
            value={departmentFilter}
            onChange={(e) => setDepartmentFilter(e.target.value)}
            className="px-3 py-2 text-xs font-medium bg-white dark:bg-black border border-neutral-300 dark:border-neutral-700 rounded-lg text-black dark:text-white"
          >
            <option value="ALL">All Departments</option>
            {departments.map((dept) => (
              <option key={dept} value={dept}>
                {dept}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={openAddModal}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white dark:text-black bg-black dark:bg-white rounded-lg hover:bg-neutral-800 dark:hover:bg-neutral-200 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          Add Teacher Login
        </button>
      </div>

      {/* Table */}
      <div className="bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-10 bg-neutral-100 dark:bg-neutral-900 rounded animate-pulse" />
            ))}
          </div>
        ) : filteredTeachers.length === 0 ? (
          <div className="py-16 px-6 text-center">
            <h3 className="text-base font-semibold text-black dark:text-white mb-1">
              {teachers.length === 0 ? 'No Teacher Logins Registered' : 'No Matching Teachers'}
            </h3>
            <p className="text-sm text-neutral-600 dark:text-neutral-400 mb-5">
              {teachers.length === 0
                ? 'Register faculty Teacher IDs and departments so they can be assigned to Divisions A–F in the Master Timetable.'
                : 'Adjust your search query or department filter.'}
            </p>
            {teachers.length === 0 && (
              <button
                type="button"
                onClick={openAddModal}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white dark:text-black bg-black dark:bg-white rounded-lg hover:bg-neutral-800 dark:hover:bg-neutral-200 transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Add First Teacher
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 text-xs font-medium text-neutral-600 dark:text-neutral-400">
                  <th className="py-3 px-4">Teacher ID</th>
                  <th className="py-3 px-4">Faculty Name</th>
                  <th className="py-3 px-4">Department</th>
                  <th className="py-3 px-4">Timetable Slots</th>
                  <th className="py-3 px-4">Password Updated</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800 text-sm">
                {filteredTeachers.map((teacher) => {
                  const assignedCount = slotsByTeacher.get(teacher.teacherId)?.length ?? 0;
                  return (
                    <tr key={teacher.teacherId} className="hover:bg-neutral-50 dark:hover:bg-neutral-900/70 transition-colors">
                      <td className="py-2.5 px-4 font-mono text-xs font-semibold text-black dark:text-white whitespace-nowrap">
                        {teacher.teacherId}
                      </td>
                      <td className="py-2.5 px-4 font-medium text-black dark:text-white">{teacher.name}</td>
                      <td className="py-2.5 px-4 text-xs text-neutral-600 dark:text-neutral-400">{teacher.department}</td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-xs text-black dark:text-white">
                        {assignedCount} assigned
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-xs text-neutral-600 dark:text-neutral-400 whitespace-nowrap">
                        {teacher.passwordUpdatedAt
                          ? teacher.passwordUpdatedAt.toDate().toLocaleDateString()
                          : 'Pending sync'}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditModal(teacher)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-black dark:text-white bg-white dark:bg-black border border-neutral-300 dark:border-neutral-700 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => openResetPwModal(teacher)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-black dark:text-white bg-white dark:bg-black border border-neutral-300 dark:border-neutral-700 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer"
                          >
                            <KeyRound className="w-3 h-3" />
                            Reset Password
                          </button>
                          <button
                            type="button"
                            onClick={() => openDeleteModal(teacher)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-black dark:text-white bg-white dark:bg-black border border-neutral-300 dark:border-neutral-700 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modals */}
      {modalMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 dark:bg-black/80">
          <div className="w-full max-w-md bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between">
              <h3 className="text-base font-bold text-black dark:text-white">
                {modalMode === 'add' && 'Add Teacher Login'}
                {modalMode === 'edit' && `Edit Teacher — ${activeTeacher?.teacherId}`}
                {modalMode === 'reset_pw' && `Reset Password — ${activeTeacher?.teacherId}`}
                {modalMode === 'delete' && `Delete Teacher — ${activeTeacher?.teacherId}`}
              </h3>
              <button
                type="button"
                onClick={closeModal}
                className="p-1.5 text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white rounded-md cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {modalMode === 'add' && (
              <form onSubmit={handleSubmitAdd} className="p-6 space-y-4">
                <div>
                  <label className="block text-xs font-medium text-black dark:text-white mb-1">
                    Teacher ID
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={32}
                    value={formTeacherId}
                    onChange={(e) => setFormTeacherId(normalizeIdentifier(e.target.value))}
                    placeholder="e.g. FAC-CS-01"
                    className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-black text-black dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-500 border border-neutral-300 dark:border-neutral-700 rounded-lg focus:border-black dark:focus:border-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-black dark:text-white mb-1">
                    Faculty Full Name
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="e.g. Dr. Meera Deshmukh"
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-black text-black dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-500 border border-neutral-300 dark:border-neutral-700 rounded-lg focus:border-black dark:focus:border-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-black dark:text-white mb-1">
                    Department
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={80}
                    value={formDepartment}
                    onChange={(e) => setFormDepartment(e.target.value)}
                    placeholder="e.g. Computer Science & Engineering"
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-black text-black dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-500 border border-neutral-300 dark:border-neutral-700 rounded-lg focus:border-black dark:focus:border-white"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-medium text-black dark:text-white">
                      Initial Login Password (Hashed via PBKDF2)
                    </label>
                    <button
                      type="button"
                      onClick={() => setFormPassword(generateStrongPassword(10))}
                      className="text-xs font-medium text-black dark:text-white hover:underline cursor-pointer"
                    >
                      Generate
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <div className="relative flex-1">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        value={formPassword}
                        onChange={(e) => setFormPassword(e.target.value)}
                        className="w-full pl-3 pr-9 py-2 text-sm font-mono bg-white dark:bg-black text-black dark:text-white border border-neutral-300 dark:border-neutral-700 rounded-lg focus:border-black dark:focus:border-white"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={handleCopyPassword}
                      className="px-3 py-2 text-xs font-medium text-black dark:text-white bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded-lg hover:bg-neutral-200 dark:hover:bg-neutral-800 cursor-pointer"
                    >
                      {copiedPw ? <Check className="w-4 h-4 text-black dark:text-white" /> : <Copy className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div className="pt-2 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={closeModal}
                    className="px-4 py-2 text-xs font-medium text-black dark:text-white bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded-lg hover:bg-neutral-200 dark:hover:bg-neutral-800 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-4 py-2 text-xs font-medium text-white dark:text-black bg-black dark:bg-white rounded-lg hover:bg-neutral-800 dark:hover:bg-neutral-200 disabled:opacity-60 cursor-pointer"
                  >
                    {submitting ? 'Saving...' : 'Create Teacher Login'}
                  </button>
                </div>
              </form>
            )}

            {modalMode === 'edit' && (
              <form onSubmit={handleSubmitEdit} className="p-6 space-y-4">
                <div>
                  <label className="block text-xs font-medium text-black dark:text-white mb-1">
                    Faculty Full Name
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-black text-black dark:text-white border border-neutral-300 dark:border-neutral-700 rounded-lg focus:border-black dark:focus:border-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-black dark:text-white mb-1">
                    Department
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={80}
                    value={formDepartment}
                    onChange={(e) => setFormDepartment(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-black text-black dark:text-white border border-neutral-300 dark:border-neutral-700 rounded-lg focus:border-black dark:focus:border-white"
                  />
                </div>

                <div className="pt-2 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={closeModal}
                    className="px-4 py-2 text-xs font-medium text-black dark:text-white bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded-lg hover:bg-neutral-200 dark:hover:bg-neutral-800 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-4 py-2 text-xs font-medium text-white dark:text-black bg-black dark:bg-white rounded-lg hover:bg-neutral-800 dark:hover:bg-neutral-200 disabled:opacity-60 cursor-pointer"
                  >
                    {submitting ? 'Updating...' : 'Save Changes'}
                  </button>
                </div>
              </form>
            )}

            {modalMode === 'reset_pw' && (
              <form onSubmit={handleSubmitResetPw} className="p-6 space-y-4">
                <p className="text-xs text-neutral-600 dark:text-neutral-400">
                  Set a new login password for <span className="font-semibold text-black dark:text-white">{activeTeacher?.name}</span>{' '}
                  (<span className="font-mono">{activeTeacher?.teacherId}</span>).
                </p>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-medium text-black dark:text-white">New Password</label>
                    <button
                      type="button"
                      onClick={() => setFormPassword(generateStrongPassword(10))}
                      className="text-xs font-medium text-black dark:text-white hover:underline cursor-pointer"
                    >
                      Generate Strong Password
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <div className="relative flex-1">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        value={formPassword}
                        onChange={(e) => setFormPassword(e.target.value)}
                        className="w-full pl-3 pr-9 py-2 text-sm font-mono bg-white dark:bg-black text-black dark:text-white border border-neutral-300 dark:border-neutral-700 rounded-lg focus:border-black dark:focus:border-white"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={handleCopyPassword}
                      className="px-3 py-2 text-xs font-medium text-black dark:text-white bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded-lg hover:bg-neutral-200 dark:hover:bg-neutral-800 cursor-pointer"
                    >
                      {copiedPw ? <Check className="w-4 h-4 text-black dark:text-white" /> : <Copy className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div className="pt-2 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={closeModal}
                    className="px-4 py-2 text-xs font-medium text-black dark:text-white bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded-lg hover:bg-neutral-200 dark:hover:bg-neutral-800 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-4 py-2 text-xs font-medium text-white dark:text-black bg-black dark:bg-white rounded-lg hover:bg-neutral-800 dark:hover:bg-neutral-200 disabled:opacity-60 cursor-pointer"
                  >
                    {submitting ? 'Resetting...' : 'Apply Password Reset'}
                  </button>
                </div>
              </form>
            )}

            {modalMode === 'delete' && (
              <div className="p-6 space-y-4">
                <p className="text-sm text-neutral-600 dark:text-neutral-400">
                  Permanently remove teacher login{' '}
                  <span className="font-mono font-semibold text-black dark:text-white">
                    {activeTeacher?.teacherId}
                  </span>{' '}
                  ({activeTeacher?.name}, {activeTeacher?.department})?
                </p>
                {activeTeacher && (slotsByTeacher.get(activeTeacher.teacherId)?.length ?? 0) > 0 && (
                  <div className="p-3 bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded-lg text-xs text-black dark:text-white">
                    This teacher currently holds{' '}
                    <span className="font-mono font-semibold">
                      {slotsByTeacher.get(activeTeacher.teacherId)?.length}
                    </span>{' '}
                    master timetable slot(s). Deleting this teacher will also clear those timetable
                    assignments atomically.
                  </div>
                )}
                <div className="pt-2 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={closeModal}
                    className="px-4 py-2 text-xs font-medium text-black dark:text-white bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded-lg hover:bg-neutral-200 dark:hover:bg-neutral-800 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleConfirmDelete}
                    className="px-4 py-2 text-xs font-medium text-white dark:text-black bg-black dark:bg-white rounded-lg hover:bg-neutral-800 dark:hover:bg-neutral-200 disabled:opacity-60 cursor-pointer"
                  >
                    {submitting ? 'Deleting...' : 'Delete Teacher'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
