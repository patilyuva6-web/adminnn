import React, { useMemo, useState } from 'react';
import { Check, Copy, Eye, EyeOff, KeyRound, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import {
  createStudentRecord,
  deleteStudentRecord,
  resetStudentPassword,
  updateStudentProfile,
} from '../services/firestoreAdmin';
import { DIVISIONS, type DivisionId, type StudentRecord } from '../types/focusguard';
import { generateStrongPassword, normalizeIdentifier } from '../utils/crypto';

interface StudentManagerViewProps {
  students: StudentRecord[];
  loading: boolean;
  onNotify: (type: 'success' | 'error', message: string) => void;
  openAddSignal: number;
}

export function StudentManagerView({
  students,
  loading,
  onNotify,
  openAddSignal,
}: StudentManagerViewProps) {
  const [search, setSearch] = useState('');
  const [divisionFilter, setDivisionFilter] = useState<'ALL' | DivisionId>('ALL');
  const [sessionFilter, setSessionFilter] = useState<'all' | 'logged_in' | 'logged_out'>('all');

  const [modalMode, setModalMode] = useState<'add' | 'edit' | 'reset_pw' | 'delete' | null>(null);
  const [activeStudent, setActiveStudent] = useState<StudentRecord | null>(null);

  const [formUsn, setFormUsn] = useState('');
  const [formName, setFormName] = useState('');
  const [formDivision, setFormDivision] = useState<DivisionId>('A');
  const [formDevice, setFormDevice] = useState('');
  const [formPassword, setFormPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [copiedPw, setCopiedPw] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  React.useEffect(() => {
    if (openAddSignal > 0) {
      openAddModal();
    }
  }, [openAddSignal]);

  const openAddModal = () => {
    setActiveStudent(null);
    setFormUsn('');
    setFormName('');
    setFormDivision('A');
    setFormDevice('Campus Workstation');
    setFormPassword(generateStrongPassword(10));
    setShowPassword(true);
    setModalMode('add');
  };

  const openEditModal = (student: StudentRecord) => {
    setActiveStudent(student);
    setFormUsn(student.usn);
    setFormName(student.name);
    setFormDivision(student.division);
    setFormDevice(student.deviceLabel);
    setModalMode('edit');
  };

  const openResetPwModal = (student: StudentRecord) => {
    setActiveStudent(student);
    setFormPassword(generateStrongPassword(10));
    setShowPassword(true);
    setModalMode('reset_pw');
  };

  const openDeleteModal = (student: StudentRecord) => {
    setActiveStudent(student);
    setModalMode('delete');
  };

  const closeModal = () => {
    if (submitting) return;
    setModalMode(null);
    setActiveStudent(null);
  };

  const filteredStudents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return students
      .filter((s) => {
        if (divisionFilter !== 'ALL' && s.division !== divisionFilter) return false;
        if (sessionFilter === 'logged_in' && !s.isLoggedIn) return false;
        if (sessionFilter === 'logged_out' && s.isLoggedIn) return false;
        if (q) {
          const divLabel = `division ${s.division}`.toLowerCase();
          const divShort = `div ${s.division}`.toLowerCase();
          const matchesDivision =
            s.division.toLowerCase() === q || divLabel.includes(q) || divShort.includes(q);
          const matchesText =
            s.usn.toLowerCase().includes(q) ||
            s.name.toLowerCase().includes(q) ||
            s.deviceLabel.toLowerCase().includes(q);
          if (!matchesText && !matchesDivision) return false;
        }
        return true;
      })
      .sort((a, b) => a.usn.localeCompare(b.usn));
  }, [students, search, divisionFilter, sessionFilter]);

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
      const normalizedUsn = normalizeIdentifier(formUsn);
      await createStudentRecord({
        usn: normalizedUsn,
        name: formName,
        division: formDivision,
        password: formPassword,
        deviceLabel: formDevice,
      });
      onNotify('success', `Student ${normalizedUsn} added to Division ${formDivision}.`);
      setModalMode(null);
    } catch (error) {
      onNotify('error', error instanceof Error ? error.message : 'Unable to create student.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeStudent) return;
    setSubmitting(true);
    try {
      await updateStudentProfile(activeStudent.usn, {
        name: formName,
        division: formDivision,
        deviceLabel: formDevice,
      });
      onNotify('success', `Updated ${activeStudent.usn} (${formName}, Division ${formDivision}).`);
      setModalMode(null);
    } catch (error) {
      onNotify('error', error instanceof Error ? error.message : 'Unable to update student.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitResetPw = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeStudent) return;
    setSubmitting(true);
    try {
      await resetStudentPassword(activeStudent.usn, formPassword);
      onNotify('success', `Password reset completed for student ${activeStudent.usn}.`);
      setModalMode(null);
    } catch (error) {
      onNotify('error', error instanceof Error ? error.message : 'Unable to reset password.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!activeStudent) return;
    setSubmitting(true);
    try {
      await deleteStudentRecord(activeStudent.usn);
      onNotify('success', `Deleted student login ${activeStudent.usn}.`);
      setModalMode(null);
    } catch (error) {
      onNotify('error', error instanceof Error ? error.message : 'Unable to delete student.');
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
              aria-label="Search students by USN, name, or division"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search USN, name, or division..."
              className="pl-9 pr-8 py-2 text-sm bg-neutral-50 dark:bg-black text-black dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-500 border border-neutral-300 dark:border-neutral-700 rounded-lg w-64 focus:bg-white dark:focus:bg-black focus:border-black dark:focus:border-white"
            />
            {search && (
              <button
                type="button"
                aria-label="Clear student search"
                onClick={() => setSearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 p-1 bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg">
            <button
              type="button"
              onClick={() => setDivisionFilter('ALL')}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                divisionFilter === 'ALL'
                  ? 'bg-black dark:bg-white text-white dark:text-black'
                  : 'text-black dark:text-white hover:bg-neutral-200 dark:hover:bg-neutral-800'
              }`}
            >
              All
            </button>
            {DIVISIONS.map((div) => (
              <button
                key={div}
                type="button"
                onClick={() => setDivisionFilter(div)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  divisionFilter === div
                    ? 'bg-black dark:bg-white text-white dark:text-black'
                    : 'text-black dark:text-white hover:bg-neutral-200 dark:hover:bg-neutral-800'
                }`}
              >
                {div}
              </button>
            ))}
          </div>

          <select
            aria-label="Filter by login session"
            value={sessionFilter}
            onChange={(e) =>
              setSessionFilter(e.target.value as 'all' | 'logged_in' | 'logged_out')
            }
            className="px-3 py-2 text-xs font-medium bg-white dark:bg-black border border-neutral-300 dark:border-neutral-700 rounded-lg text-black dark:text-white"
          >
            <option value="all">All Sessions</option>
            <option value="logged_in">Logged In Only</option>
            <option value="logged_out">Not Logged In</option>
          </select>
        </div>

        <button
          type="button"
          onClick={openAddModal}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white dark:text-black bg-black dark:bg-white rounded-lg hover:bg-neutral-800 dark:hover:bg-neutral-200 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          Add Student Login
        </button>
      </div>

      {/* Data Table */}
      <div className="bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-10 bg-neutral-100 dark:bg-neutral-900 rounded animate-pulse" />
            ))}
          </div>
        ) : filteredStudents.length === 0 ? (
          <div className="py-16 px-6 text-center">
            <h3 className="text-base font-semibold text-black dark:text-white mb-1">
              {students.length === 0 ? 'No Student Logins Registered' : 'No Matching Students'}
            </h3>
            <p className="text-sm text-neutral-600 dark:text-neutral-400 mb-5">
              {students.length === 0
                ? 'Add student USN credentials and assign each student to Division A through F.'
                : 'Adjust your search query or division filter to view student records.'}
            </p>
            {students.length === 0 && (
              <button
                type="button"
                onClick={openAddModal}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white dark:text-black bg-black dark:bg-white rounded-lg hover:bg-neutral-800 dark:hover:bg-neutral-200 transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Add First Student
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 text-xs font-medium text-neutral-600 dark:text-neutral-400">
                  <th className="py-3 px-4">USN</th>
                  <th className="py-3 px-4">Student Name</th>
                  <th className="py-3 px-4">Division</th>
                  <th className="py-3 px-4">Session Status</th>
                  <th className="py-3 px-4">Break Code</th>
                  <th className="py-3 px-4">Password Updated</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800 text-sm">
                {filteredStudents.map((student) => (
                  <tr key={student.usn} className="hover:bg-neutral-50 dark:hover:bg-neutral-900/70 transition-colors">
                    <td className="py-2.5 px-4 font-mono text-xs font-semibold text-black dark:text-white whitespace-nowrap">
                      {student.usn}
                    </td>
                    <td className="py-2.5 px-4 text-black dark:text-white">
                      <div className="font-medium">{student.name}</div>
                      {student.deviceLabel && (
                        <div className="text-xs text-neutral-500 dark:text-neutral-400">{student.deviceLabel}</div>
                      )}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-xs font-semibold text-black dark:text-white">
                      Division {student.division}
                    </td>
                    <td className="py-2.5 px-4 text-xs font-medium">
                      <span
                        className={
                          student.isLoggedIn
                            ? 'text-black dark:text-white font-semibold'
                            : 'text-neutral-500 dark:text-neutral-400'
                        }
                      >
                        {student.isLoggedIn ? 'Logged In' : 'Not Logged In'}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-xs font-semibold text-black dark:text-white">
                      {student.breakCode}
                      <span className="text-neutral-500 dark:text-neutral-400 font-sans font-normal ml-1.5">
                        · {student.breakCodeActive ? 'Active' : 'Off'}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-xs text-neutral-600 dark:text-neutral-400 whitespace-nowrap">
                      {student.passwordUpdatedAt
                        ? student.passwordUpdatedAt.toDate().toLocaleDateString()
                        : 'Pending sync'}
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditModal(student)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-black dark:text-white bg-white dark:bg-black border border-neutral-300 dark:border-neutral-700 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" />
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => openResetPwModal(student)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-black dark:text-white bg-white dark:bg-black border border-neutral-300 dark:border-neutral-700 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer"
                        >
                          <KeyRound className="w-3 h-3" />
                          Reset Password
                        </button>
                        <button
                          type="button"
                          onClick={() => openDeleteModal(student)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-black dark:text-white bg-white dark:bg-black border border-neutral-300 dark:border-neutral-700 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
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
                {modalMode === 'add' && 'Add Student Login'}
                {modalMode === 'edit' && `Edit Student — ${activeStudent?.usn}`}
                {modalMode === 'reset_pw' && `Reset Password — ${activeStudent?.usn}`}
                {modalMode === 'delete' && `Delete Student — ${activeStudent?.usn}`}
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
                    USN (University Seat Number)
                  </label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    maxLength={32}
                    value={formUsn}
                    onChange={(e) => setFormUsn(normalizeIdentifier(e.target.value))}
                    placeholder="e.g. 1BM23CS001"
                    className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-black text-black dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-500 border border-neutral-300 dark:border-neutral-700 rounded-lg focus:border-black dark:focus:border-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-black dark:text-white mb-1">
                    Student Full Name
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="e.g. Aarav Kulkarni"
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-black text-black dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-500 border border-neutral-300 dark:border-neutral-700 rounded-lg focus:border-black dark:focus:border-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-black dark:text-white mb-1.5">
                    Division (A–F)
                  </label>
                  <div className="grid grid-cols-6 gap-1.5">
                    {DIVISIONS.map((div) => (
                      <button
                        key={div}
                        type="button"
                        onClick={() => setFormDivision(div)}
                        className={`py-2 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                          formDivision === div
                            ? 'bg-black dark:bg-white text-white dark:text-black border-black dark:border-white'
                            : 'bg-white dark:bg-black text-black dark:text-white border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-900'
                        }`}
                      >
                        {div}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-black dark:text-white mb-1">
                    Assigned Terminal / Device Label
                  </label>
                  <input
                    type="text"
                    maxLength={80}
                    value={formDevice}
                    onChange={(e) => setFormDevice(e.target.value)}
                    placeholder="e.g. Lab 2 - Node 14"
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
                    {submitting ? 'Saving...' : 'Create Student Login'}
                  </button>
                </div>
              </form>
            )}

            {modalMode === 'edit' && (
              <form onSubmit={handleSubmitEdit} className="p-6 space-y-4">
                <div>
                  <label className="block text-xs font-medium text-black dark:text-white mb-1">
                    Student Full Name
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
                  <label className="block text-xs font-medium text-black dark:text-white mb-1.5">
                    Division (A–F)
                  </label>
                  <div className="grid grid-cols-6 gap-1.5">
                    {DIVISIONS.map((div) => (
                      <button
                        key={div}
                        type="button"
                        onClick={() => setFormDivision(div)}
                        className={`py-2 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                          formDivision === div
                            ? 'bg-black dark:bg-white text-white dark:text-black border-black dark:border-white'
                            : 'bg-white dark:bg-black text-black dark:text-white border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-900'
                        }`}
                      >
                        {div}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-black dark:text-white mb-1">
                    Assigned Terminal / Device Label
                  </label>
                  <input
                    type="text"
                    maxLength={80}
                    value={formDevice}
                    onChange={(e) => setFormDevice(e.target.value)}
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
                  Set a new login password for <span className="font-semibold text-black dark:text-white">{activeStudent?.name}</span>{' '}
                  (<span className="font-mono">{activeStudent?.usn}</span>). Copy the password before saving;
                  only the salted PBKDF2 hash is stored in Firestore.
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
                  Permanently remove student account{' '}
                  <span className="font-mono font-semibold text-black dark:text-white">
                    {activeStudent?.usn}
                  </span>{' '}
                  ({activeStudent?.name}, Division {activeStudent?.division})? This immediately revokes
                  their FocusGuard login credentials.
                </p>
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
                    {submitting ? 'Deleting...' : 'Delete Student'}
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
