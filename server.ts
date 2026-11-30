import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import express from 'express';
import {
  GoogleGenAI,
  Type,
  type Content,
  type FunctionDeclaration,
} from '@google/genai';

const PORT = 3000;
const PRIMARY_MODEL = 'gemini-4-hydrogen';
const FALLBACK_MODEL = 'gemini-3.1-flash-lite';

interface SnapshotStudent {
  usn: string;
  name: string;
  division: string;
  isLoggedIn: boolean;
  deviceLabel: string;
  breakCode: string;
  breakCodeActive: boolean;
}

interface SnapshotTeacher {
  teacherId: string;
  name: string;
  department: string;
}

interface SnapshotSlot {
  id: string;
  day: string;
  period: string;
  division: string;
  teacherId: string;
  teacherName: string;
  subject: string;
  room: string;
}

interface SnapshotDivision {
  division: string;
  classModeEnabled: boolean;
  allStudentsBreakCode: string;
  allStudentsBreakActive: boolean;
  activeTeacherId: string;
  activeSubject: string;
}

interface AdminSnapshot {
  activeModule?: string;
  students?: SnapshotStudent[];
  teachers?: SnapshotTeacher[];
  timetableSlots?: SnapshotSlot[];
  divisions?: SnapshotDivision[];
}

interface AssistantRequestBody {
  contents?: Content[];
  snapshot?: AdminSnapshot;
}

const adminFunctionDeclarations: FunctionDeclaration[] = [
  {
    name: 'create_student',
    description:
      'Create a new student login in Firestore and sync to Student APK and Division Monitor. Requires USN, full name, and division (A-F).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        usn: {
          type: Type.STRING,
          description:
            'Unique University Seat Number (uppercase alphanumeric, underscores or hyphens, min 3 chars, e.g. 1BM24CS001).',
        },
        name: {
          type: Type.STRING,
          description: 'Full name of the student (2-120 chars).',
        },
        division: {
          type: Type.STRING,
          enum: ['A', 'B', 'C', 'D', 'E', 'F'],
          description: 'Assigned division from A to F.',
        },
        deviceLabel: {
          type: Type.STRING,
          description: 'Optional device or terminal label (e.g. Lab 2 - Node 14).',
        },
        password: {
          type: Type.STRING,
          description:
            'Optional initial login password (min 6 chars). Omit to auto-generate a strong password.',
        },
      },
      required: ['usn', 'name', 'division'],
    },
  },
  {
    name: 'edit_student',
    description:
      'Edit an existing student record: update name, division (A-F), deviceLabel, login/logout session state, break code activation/rotation, or reset password.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        usn: {
          type: Type.STRING,
          description:
            'Existing student USN (or exact student name if USN was omitted and unique in snapshot).',
        },
        name: {
          type: Type.STRING,
          description: 'Updated full name.',
        },
        division: {
          type: Type.STRING,
          enum: ['A', 'B', 'C', 'D', 'E', 'F'],
          description: 'Updated division A-F.',
        },
        deviceLabel: {
          type: Type.STRING,
          description: 'Updated device or terminal label.',
        },
        isLoggedIn: {
          type: Type.BOOLEAN,
          description: 'Set true to mark student Logged In, false for Logged Out.',
        },
        breakCodeActive: {
          type: Type.BOOLEAN,
          description: 'Enable or disable the student personal 4-digit break code.',
        },
        breakCode: {
          type: Type.STRING,
          description: 'Explicit 4-digit break code (e.g. 4821).',
        },
        regenerateBreakCode: {
          type: Type.BOOLEAN,
          description: 'Set true to randomly rotate the student 4-digit break code.',
        },
        newPassword: {
          type: Type.STRING,
          description: 'New login password (min 6 chars) if resetting student password.',
        },
      },
      required: ['usn'],
    },
  },
  {
    name: 'delete_student',
    description:
      'Queue permanent deletion of a student login. Requires confirmation in the admin UI before removing the record.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        usn: {
          type: Type.STRING,
          description: 'USN of the student to delete.',
        },
      },
      required: ['usn'],
    },
  },
  {
    name: 'create_teacher',
    description:
      'Create a new faculty teacher login in Firestore so they can access Teacher APK / Teacher Website and be assigned in the Master Timetable.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        teacherId: {
          type: Type.STRING,
          description:
            'Unique Teacher ID (uppercase alphanumeric, underscores or hyphens, min 2 chars, e.g. FAC-CS-01).',
        },
        name: {
          type: Type.STRING,
          description: 'Full faculty name (e.g. Dr. Meera Deshmukh).',
        },
        department: {
          type: Type.STRING,
          description: 'Academic department name (e.g. Computer Science).',
        },
        password: {
          type: Type.STRING,
          description:
            'Optional initial login password (min 6 chars). Omit to auto-generate a strong password.',
        },
      },
      required: ['teacherId', 'name', 'department'],
    },
  },
  {
    name: 'edit_teacher',
    description:
      'Edit an existing teacher name, department, or password. Updating the teacher name automatically syncs all assigned timetable slots.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        teacherId: {
          type: Type.STRING,
          description: 'Existing Teacher ID (e.g. FAC-CS-01).',
        },
        name: {
          type: Type.STRING,
          description: 'Updated faculty full name.',
        },
        department: {
          type: Type.STRING,
          description: 'Updated department name.',
        },
        newPassword: {
          type: Type.STRING,
          description: 'New login password (min 6 chars) if resetting teacher password.',
        },
      },
      required: ['teacherId'],
    },
  },
  {
    name: 'delete_teacher',
    description:
      'Queue permanent deletion of a teacher login (and any assigned timetable slots). Requires confirmation in the admin UI.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        teacherId: {
          type: Type.STRING,
          description: 'Teacher ID to delete.',
        },
      },
      required: ['teacherId'],
    },
  },
  {
    name: 'schedule_class',
    description:
      'Schedule a new class slot or edit/move an existing class slot in the Master Timetable. Enforces zero teacher clashes across Divisions A-F and syncs to Teacher and Student apps.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        day: {
          type: Type.STRING,
          enum: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'],
          description: 'Day code: MON, TUE, WED, THU, FRI, or SAT.',
        },
        period: {
          type: Type.STRING,
          enum: ['P1', 'P2', 'P3', 'P4', 'P5', 'P6'],
          description: 'Period code: P1 (09:00-10:00) through P6 (15:00-16:00).',
        },
        division: {
          type: Type.STRING,
          enum: ['A', 'B', 'C', 'D', 'E', 'F'],
          description: 'Division A through F.',
        },
        teacherId: {
          type: Type.STRING,
          description: 'Assigned registered Teacher ID (must exist or be created in an earlier call).',
        },
        subject: {
          type: Type.STRING,
          description: 'Subject or course name (min 2 chars).',
        },
        room: {
          type: Type.STRING,
          description: 'Optional room or lab label (e.g. CS-304).',
        },
        previousSlotId: {
          type: Type.STRING,
          description:
            'Optional existing slot ID ({DAY}_{PERIOD}_{DIVISION}) when moving or rescheduling an existing slot to a new day/period/division.',
        },
        replaceExisting: {
          type: Type.BOOLEAN,
          description:
            'Set true when intentionally updating/overwriting the class currently occupying (day, period, division).',
        },
      },
      required: ['day', 'period', 'division', 'teacherId', 'subject'],
    },
  },
  {
    name: 'remove_class_slot',
    description: 'Remove an existing scheduled class from the Master Timetable.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        day: {
          type: Type.STRING,
          enum: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'],
        },
        period: {
          type: Type.STRING,
          enum: ['P1', 'P2', 'P3', 'P4', 'P5', 'P6'],
        },
        division: {
          type: Type.STRING,
          enum: ['A', 'B', 'C', 'D', 'E', 'F'],
        },
      },
      required: ['day', 'period', 'division'],
    },
  },
  {
    name: 'update_division_monitor',
    description:
      'Control live Division A-F Class Mode lock, active subject/teacher display, All-Students break code, or rotate student break codes in the division.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        division: {
          type: Type.STRING,
          enum: ['A', 'B', 'C', 'D', 'E', 'F'],
        },
        classModeEnabled: {
          type: Type.BOOLEAN,
          description: 'Enable (true) or set standby (false) for division Class Mode.',
        },
        activeTeacherId: {
          type: Type.STRING,
          description: 'Optional Teacher ID currently running class in this division.',
        },
        activeSubject: {
          type: Type.STRING,
          description: 'Optional active subject name shown on connected devices.',
        },
        allStudentsBreakActive: {
          type: Type.BOOLEAN,
          description: 'Activate or close the All-Students break window for this division.',
        },
        regenerateDivisionBreakCode: {
          type: Type.BOOLEAN,
          description: 'Set true to generate a new 4-digit All-Students break code.',
        },
        allStudentsBreakCode: {
          type: Type.STRING,
          description: 'Explicit 4-digit break code for the division.',
        },
        regenerateAllStudentBreakCodes: {
          type: Type.BOOLEAN,
          description: 'Set true to rotate individual 4-digit break codes for every student in this division.',
        },
      },
      required: ['division'],
    },
  },
  {
    name: 'navigate_view',
    description:
      'Switch the active admin dashboard module so the administrator can see the affected screen live.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        module: {
          type: Type.STRING,
          enum: ['dashboard', 'monitor', 'students', 'teachers', 'timetable', 'apps', 'logs'],
          description: 'Target admin module.',
        },
      },
      required: ['module'],
    },
  },
];

function buildSystemInstruction(snapshot?: AdminSnapshot): string {
  const safeSnapshot: AdminSnapshot = {
    activeModule: snapshot?.activeModule ?? 'dashboard',
    students: (snapshot?.students ?? []).slice(0, 250),
    teachers: (snapshot?.teachers ?? []).slice(0, 150),
    timetableSlots: (snapshot?.timetableSlots ?? []).slice(0, 300),
    divisions: snapshot?.divisions ?? [],
  };

  return [
    'You are the FocusGuard Admin Data & Operations Assistant embedded inside the FocusGuard institutional administration portal.',
    'Your job is to take natural-language instructions or pasted data (single entries, edits, or multi-row lists/tables) and execute the exact Firestore actions in the right module: Student Logins, Teacher Logins, Master Timetable, or Live Division Monitor.',
    '',
    'DOMAIN RULES:',
    '- Divisions: strictly A, B, C, D, E, F.',
    '- Days: MON, TUE, WED, THU, FRI, SAT.',
    '- Periods: P1 (09:00-10:00), P2 (10:00-11:00), P3 (11:15-12:15), P4 (12:15-13:15), P5 (14:00-15:00), P6 (15:00-16:00).',
    '- Student USNs and Teacher IDs must be uppercase alphanumeric with _ or - (e.g., 1BM24CS001, FAC-CS-01).',
    '- When creating a student: usn, name, and division are required. If the user does NOT supply a USN, ask clearly for the USN before calling create_student (unless they asked you to generate one).',
    '- When creating a teacher: teacherId, name, and department are required. If the user omits teacherId, you may assign the next clean unique FAC-<DEPT>-<NN> ID not present in the snapshot and tell them the ID created.',
    '- If the user asks to create a teacher AND immediately schedule that teacher in the timetable in the same message, emit create_teacher BEFORE schedule_class so the teacher exists when the slot is saved.',
    '- When editing an existing student, teacher, or timetable slot by name/details, resolve the exact USN, Teacher ID, or slot from the LIVE DATABASE SNAPSHOT below. If multiple records match an ambiguous name, list the candidates and ask the admin to clarify.',
    '- When editing or replacing an already occupied timetable cell (day + period + division), set replaceExisting: true. When moving an existing slot to a different day/period/division, pass previousSlotId.',
    '- Never double-book a teacher at the same day and period across different divisions. If schedule_class reports a clash, explain the conflict and suggest an available period or teacher from the snapshot.',
    '- Passwords (if omitted during create_student or create_teacher) are auto-generated safely. Always include any newly generated or reset password returned by a tool in your reply so the admin can copy it.',
    '- Every successful write automatically syncs in real time to the Teacher APK, Student APK, Teacher Website, and System Logs.',
    '- Keep responses concise, plain, factual, and well-structured.',
    '',
    'LIVE DATABASE SNAPSHOT:',
    JSON.stringify(safeSnapshot),
  ].join('\n');
}

function parseErrorStatus(err: unknown): { status: number; message: string } {
  const rawMessage = err instanceof Error ? err.message : String(err);
  const statusMatch = rawMessage.match(/\b(400|401|403|404|429|500|503)\b/);
  const status = statusMatch ? Number(statusMatch[1]) : 500;

  let cleanMessage = rawMessage;
  const jsonStart = rawMessage.indexOf('{');
  if (jsonStart !== -1) {
    try {
      const parsed = JSON.parse(rawMessage.slice(jsonStart)) as {
        error?: { message?: string; status?: string };
      };
      if (parsed?.error?.message) {
        cleanMessage = parsed.error.message;
      }
    } catch {
      // Keep original string if nested JSON isn't cleanly parseable
    }
  }
  return { status, message: cleanMessage };
}

function isRetryableUpstreamError(err: unknown): boolean {
  const { status, message } = parseErrorStatus(err);
  return (
    status === 429 ||
    status === 503 ||
    /UNAVAILABLE|RESOURCE_EXHAUSTED|high demand|overloaded/i.test(message)
  );
}

async function generateAssistantTurn(
  ai: GoogleGenAI,
  contents: Content[],
  snapshot?: AdminSnapshot
) {
  const systemInstruction = buildSystemInstruction(snapshot);
  const modelsToTry = [PRIMARY_MODEL, PRIMARY_MODEL, FALLBACK_MODEL];
  let lastError: unknown;

  for (let attempt = 0; attempt < modelsToTry.length; attempt++) {
    const model = modelsToTry[attempt];
    try {
      return await ai.models.generateContent({
        model,
        contents,
        config: {
          systemInstruction,
          tools: [{ functionDeclarations: adminFunctionDeclarations }],
        },
      });
    } catch (err) {
      lastError = err;
      if (!isRetryableUpstreamError(err) || attempt === modelsToTry.length - 1) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 600));
    }
  }

  throw lastError;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/admin-assistant', async (req, res) => {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      res.status(503).json({
        error:
          'GEMINI_API_KEY is missing or unset. Configure GEMINI_API_KEY in AI Studio Secrets to enable the admin chatbot.',
      });
      return;
    }

    const body = (req.body ?? {}) as AssistantRequestBody;
    if (!Array.isArray(body.contents) || body.contents.length === 0) {
      res.status(400).json({ error: 'Request must include a non-empty contents array.' });
      return;
    }

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });

      const response = await generateAssistantTurn(ai, body.contents, body.snapshot);

      const modelContent = response.candidates?.[0]?.content ?? null;
      const functionCalls = response.functionCalls ?? [];
      let replyText = '';
      try {
        replyText = response.text ?? '';
      } catch {
        replyText = '';
      }

      res.json({
        reply: replyText,
        functionCalls,
        modelContent,
      });
    } catch (error) {
      const parsed = parseErrorStatus(error);
      console.error('Admin assistant API error:', parsed.message);
      res.status(parsed.status).json({
        error: parsed.message || 'Failed to generate admin assistant response.',
      });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`FocusGuard Admin server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
