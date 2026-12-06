/* --------------------------- presets ---------------------------- */
const PRESETS = [
  {
    key: 'flowchart_en',
    en: 'Flowchart (English)',
    he: 'תרשים זרימה (אנגלית)',
    code: `flowchart TD
    A([User Action]) --> B{Valid Authentication?}
    B -- Yes --> C[Load Dashboard]
    B -- No --> D[Display Login Error]
    C --> E[(Fetch User Profile)]`
  },
  {
    key: 'flowchart_he',
    en: 'Flowchart (Hebrew, RTL)',
    he: 'תרשים זרימה (עברית)',
    code: `flowchart RL
    A([פעולת משתמש]) --> B{אימות תקין?}
    B -- כן --> C[טעינת לוח בקרה]
    B -- לא --> D[הצגת שגיאת התחברות]
    C --> E[(טעינת פרופיל משתמש)]`
  },
  {
    key: 'flowchart_mixed',
    en: 'Flowchart (mixed Hebrew + English)',
    he: 'תרשים זרימה (עברית + אנגלית)',
    code: `flowchart RL
    A([קבלת הזמנה]) --> B["בדיקת מלאי ב-ERP"]
    B --> C{"יש במלאי? (Stock > 0)"}
    C -- כן --> D[שליחה ל-WMS]
    C -- לא --> E[הזמנת רכש PO-1234]
    D --> F[(SQL Server)]
    E --> F`
  },
  {
    key: 'sequence_en',
    en: 'Sequence diagram (English)',
    he: 'דיאגרמת רצף (אנגלית)',
    code: `sequenceDiagram
    autonumber
    actor Client
    participant API
    participant DB
    Client->>API: POST /login
    API->>DB: Verify credentials
    DB-->>API: User record
    API-->>Client: 200 OK + JWT Token`
  },
  {
    key: 'sequence_he',
    en: 'Sequence diagram (Hebrew)',
    he: 'דיאגרמת רצף (עברית)',
    code: `sequenceDiagram
    autonumber
    actor U as משתמש
    participant S as שרת
    participant D as מסד נתונים
    U->>S: בקשת התחברות
    S->>D: בדיקת סיסמה
    D-->>S: אישור משתמש
    S-->>U: התחברות הצליחה`
  },
  {
    key: 'class_en',
    en: 'Class diagram',
    he: 'דיאגרמת מחלקות',
    code: `classDiagram
    class User {
        +String username
        +String email
        +login()
    }
    class Admin {
        +String permissions
        +deleteUser()
    }
    User <|-- Admin`
  },
  {
    key: 'state_en',
    en: 'State diagram',
    he: 'דיאגרמת מצבים',
    code: `stateDiagram-v2
    [*] --> Idle
    Idle --> Processing : Submit
    Processing --> Success : Valid
    Processing --> Failed : Invalid
    Failed --> Idle : Retry
    Success --> [*]`
  },
  {
    key: 'gantt_en',
    en: 'Gantt chart (English)',
    he: 'גאנט (אנגלית)',
    code: `gantt
    dateFormat YYYY-MM-DD
    title Product Launch Schedule
    section Design
    UI Mockups :done, d1, 2026-01-01, 2026-01-15
    section Dev
    Backend API :active, d2, 2026-01-16, 20d
    Frontend App :d3, after d2, 15d`
  },
  {
    key: 'gantt_he',
    en: 'Gantt chart (Hebrew)',
    he: 'גאנט / לוח זמנים (עברית)',
    code: `gantt
    dateFormat YYYY-MM-DD
    title לוח זמנים להשקת מוצר
    section עיצוב
    אפיון ממשק :done, h1, 2026-01-01, 2026-01-15
    section פיתוח
    שרת אחורי :active, h2, 2026-01-16, 20d
    ממשק משתמש :h3, after h2, 15d`
  }
];

const WF_TEMPLATES = [
  {
    key: 'wf_order_he',
    en: 'Order handling (Hebrew)',
    he: 'טיפול בהזמנה (עברית)',
    dir: 'TD',
    src: `קבלת הזמנה מלקוח
בדיקת מלאי ב-ERP
יש במלאי?
  כן:
    שליחה למחסן (WMS)
    שליחת אישור ללקוח
  לא:
    הזמנת רכש מספק
    המתנה לקבלת סחורה
    חזור לבדיקת מלאי
נתונים: עדכון SQL Server
סוף: ההזמנה הושלמה`
  },
  {
    key: 'wf_order_en',
    en: 'Order handling (English)',
    he: 'טיפול בהזמנה (אנגלית)',
    dir: 'TD',
    src: `Receive customer order
Check stock in ERP
In stock?
  Yes:
    Send to warehouse (WMS)
    Email confirmation to customer
  No:
    Create purchase order
    Wait for goods
    → Check stock in ERP
data: Update SQL Server
end: Order completed`
  },
  {
    key: 'wf_approval',
    en: 'Approval with loop (English)',
    he: 'אישור עם חזרה (אנגלית)',
    dir: 'TD',
    src: `Employee submits request
Manager review
Approved?
  Yes:
    Amount over 10,000?
      Yes: CFO approval
      No: Auto-approve
  Needs changes:
    Employee updates request
    → Manager review
  No: end: Request rejected
Notify employee
end: Done`
  },
  {
    key: 'wf_lanes_he',
    en: 'Departments / swim lanes (Hebrew)',
    he: 'מחלקות / נתיבים (עברית)',
    dir: 'LR',
    src: `# מכירות
פנייה מלקוח
הכנת הצעת מחיר
הלקוח אישר?
  לא: סוף: העסקה בוטלה
  כן: פתיחת הזמנה
# מחסן
ליקוט ואריזה
משלוח ללקוח
# כספים
הפקת חשבונית
נתונים: רישום בהנהלת חשבונות
סוף: תהליך הושלם`
  }
];
