# קוד המקור של FlowChartCreation

כלי שמצייר תרשימי תהליך מטקסט פשוט, בעברית ובאנגלית.

במאגר הזה נמצא **רק קוד המקור**. האפליקציה המוכנה לא נשמרת כאן: בונים אותה במחשב שלכם, בארבעת השלבים שבהמשך.

English: [README.md](README.md)

<div dir="rtl">

| מה מחפשים | לאן ללכת |
|---|---|
| איך **משתמשים** באפליקציה | [מדריך למשתמש](Source/server_src/README_HE.md) |
| איך מחברים **סוכני AI** | [מדריך לסוכנים](Source/server_src/AGENT_GUIDE_HE.md) |
| איך הקוד מאורגן | [ARCHITECTURE.md](Source/ARCHITECTURE.md) (באנגלית) |
| בדיקות, עיצוב הקוד, סרטון ההדרכה | [BUILD.md](Source/BUILD.md) (באנגלית) |

</div>

---

## לפני שמתחילים (פעם אחת בכל מחשב)

התקינו את שתי התוכנות האלה:

<div dir="rtl">

| תוכנה | גרסה | מאיפה | איך בודקים שהיא עובדת |
|---|---|---|---|
| **Node.js** (כולל npm) | 18 ומעלה | <https://nodejs.org> – קובץ ההתקנה של גרסת **LTS** | `node --version` |
| **Python** | 3.10 ומעלה | <https://www.python.org/downloads/> – ב-Windows סמנו **"Add python.exe to PATH"** | `python --version` |

</div>

- **ב-Windows:** הקלידו את כל הפקודות שבעמוד הזה ב-**Command Prompt** (תפריט התחל, הקלידו `cmd` ולחצו Enter).
- **במק ובלינוקס:** השתמשו ב-Terminal, וכתבו `python3` בכל מקום שכתוב כאן `python`.
- אם חלון פקודות היה פתוח בזמן ההתקנה, סגרו אותו ופתחו חלון חדש.

## בניית האפליקציה

### שלב 1 – הורדת קוד המקור

עם Git:

```
git clone https://github.com/YaiRotem/FlowChartCreation.git
```

בלי Git: בעמוד של GitHub לחצו **Code** ואז **Download ZIP**, וחלצו את כל קובץ ה-ZIP.

### שלב 2 – מעבר לתיקייה `Source`

```
cd FlowChartCreation
cd Source
```

דרך קלה יותר ב-Windows, וזו הדרך גם אם הורדתם ZIP: פתחו את התיקייה `Source` בסייר הקבצים (זו שיש בה הקובץ `build.py`), לחצו על שורת הכתובת, הקלידו `cmd` ולחצו Enter. ייפתח חלון פקודות בתיקייה הנכונה.

**את כל הפקודות הבאות מריצים מתוך התיקייה `Source`.**

### שלב 3 – הורדת הספריות (נדרש אינטרנט)

```
npm ci
```

הפקודה יוצרת את התיקייה `node_modules`. מריצים אותה פעם אחת, וחוזרים עליה רק אם הקובץ `package-lock.json` השתנה.

ייתכן ש-npm יציג אזהרות על חבילות ישנות (*deprecated*) או על *vulnerabilities*. המשיכו לשלב 4, ו**אל תריצו `npm audit fix`**: הפקודה עלולה להחליף את הספריות בגרסאות שהאפליקציה לא נבדקה איתן.

### שלב 4 – בנייה ואריזה

הריצו את שתי הפקודות האלה, בסדר הזה:

```
python build.py
python package.py
```

הפקודה `build.py` נמשכת כ-10 עד 30 שניות. היא הצליחה אם הופיעו שלוש שורות כמו אלה (הגרסה והגודל אצלכם יכולים להיות שונים):

```
parity: 8482/8482 identical
live editing: 4000/4000 identical
built 3.3.0 4423 KB  mermaid 10.9.3 jspdf 2.5.2 | escaped 4 control chars
```

הפקודה `package.py` מציגה את רשימת הקבצים שנארזו, והשורה האחרונה מתחילה ב-`zip`:

```
zip 2575 KB
```

**האפליקציה מוכנה.** כדי להפעיל אותה, פתחו את התיקייה `Source/dist/FlowChartCreation` ולחצו לחיצה כפולה על `start_server.bat` (במק ובלינוקס: הריצו <code dir="ltr">./start_server.sh</code>).

## מה מקבלים

הכול נוצר בתוך `Source/dist`:

<div dir="rtl">

| נתיב | מה זה |
|---|---|
| <code dir="ltr">dist/FlowChartCreation/</code> | תיקיית האפליקציה המוכנה |
| `dist/FlowChartCreation/start_server.bat` (במק ובלינוקס: `start_server.sh`) | מפעיל את האפליקציה – הדרך הרגילה לעבוד |
| `dist/FlowChartCreation/FlowChartCreation.html` | דף האפליקציה. הוא נפתח גם בלחיצה כפולה, בלי השרת; התרשימים נשמרים אז רק באותו דפדפן |
| `dist/FlowChartCreation.zip` | אותה תיקייה בקובץ אחד, מוכנה לשליחה למשתמשים |

</div>

**בדיקת התוצאה (רשות):** בתיקייה `dist/FlowChartCreation` לחצו לחיצה כפולה על `verify_files.bat` (במק ובלינוקס: הריצו <code dir="ltr">./verify_files.sh</code>). בכל שורה צריך להופיע **OK**.

## אחרי שמשנים את הקוד

1. ערכו רק קבצים שבתוך `Source`, אבל לא בתוך `Source/dist`.
2. חזרו על שלב 4.
3. העלו ל-Git רק את קוד המקור. הקובץ <code dir="ltr">.gitignore</code> דואג ש-`dist` ו-`node_modules` לא ייכנסו.

> **אל תעבדו עם התרשימים שלכם בתוך `Source/dist`.** הפקודה `package.py` מוחקת ויוצרת מחדש את `dist/FlowChartCreation` בכל פעם, כולל התיקייה `charts`, שבה האפליקציה שומרת את התרשימים שלכם. לשימוש יומיומי העתיקו את התיקייה `FlowChartCreation` למקום אחר והפעילו משם.

כדי לשנות את מספר הגרסה, ערכו רק את `Source/VERSION` ובנו מחדש. הבנייה מעתיקה את המספר אל `server.py`, `fcc_mcp.py` ו-`BUILD.md`, ולכן יש להעלות ל-Git את שלושת הקבצים האלה יחד עם `VERSION`.

לפני שממזגים שינוי, הריצו את כל הבדיקות: ראו [BUILD.md, הפרק Test](Source/BUILD.md#test).

## אם משהו לא עובד

<div dir="rtl">

| מה רואים | מה עושים |
|---|---|
| <code dir="ltr">'node' is not recognized</code>, <code dir="ltr">'npm' is not recognized</code> או `command not found` (עבור `node` או `npm`) | התקינו Node.js ופתחו חלון פקודות חדש. |
| <code dir="ltr">'python' is not recognized</code>, או שנפתחת החנות של Microsoft | התקינו Python עם הסימון "Add python.exe to PATH" ופתחו חלון פקודות חדש. אם זה עדיין קורה, כתבו `py` במקום `python`. |
| `npm.ps1 cannot be loaded because running scripts is disabled` | אתם ב-PowerShell. עברו ל-Command Prompt (`cmd`). |
| הודעה של `npm ci` שחסר `package-lock.json`, או הודעה של Python‏: `can't open file ... build.py` | אתם לא בתיקייה `Source`. חזרו על שלב 2. |
| `No such file or directory: ... node_modules/mermaid/package.json` | הספריות חסרות. בצעו את שלב 3. |
| הפקודה `package.py` נעצרת עם `No such file or directory: ... FlowChartCreation.html` | האפליקציה עוד לא נבנתה. הריצו קודם `python build.py`. |
| הפקודה `package.py` נעצרת עם `PermissionError` (ב-Windows) | האפליקציה עדיין פועלת מתוך `dist`, או שקובץ שם פתוח. לחצו קליק ימני על סמל האפליקציה ליד השעון ובחרו **יציאה**, סגרו כל תוכנה או חלון שפתוחים על התיקייה, והריצו שוב `python build.py` ואז `python package.py`. |
| `BUILD STOPPED: ... give different results` | כלל השתנה רק בצד אחד. כל כלל כתוב פעמיים, ב-JavaScript וב-Python; שנו את שניהם. ראו [ARCHITECTURE.md](Source/ARCHITECTURE.md#twins-and-their-guards) (באנגלית). |

</div>

## רישיון

רישיון MIT – ראו [LICENSE](LICENSE).
