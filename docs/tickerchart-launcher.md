# فتح تكرتشارت مع رزق

دخول منصة رزق يفتح تكرتشارت تلقائياً عبر جسر المتصفح. زر **تكرتشارت** في الشريط الثابت يبقى فتحاً يدوياً إضافياً.

على ويندوز يمكن تشغيل تكرتشارت ورزق معاً بهذا الملف:

`scripts/open_tickerchart_and_rizg.bat`

انسخ المقطع التالي إلى ملف `.bat` إن احتجت نسخة مستقلة:

```bat
@echo off
chcp 65001 >nul
setlocal
set "RIZG_URL=https://rizg.vercel.app/"
set "TICKCHART_WEB=https://www.tickerchart.net/app/ar"
set "TICKCHART_LNK=%USERPROFILE%\Desktop\TickerChart Net.lnk"
set "TICKCHART_EXE="

if exist "%ProgramFiles%\TickerChart Live\TickerChart.exe" set "TICKCHART_EXE=%ProgramFiles%\TickerChart Live\TickerChart.exe"
if not defined TICKCHART_EXE if exist "%ProgramFiles(x86)%\TickerChart Live\TickerChart.exe" set "TICKCHART_EXE=%ProgramFiles(x86)%\TickerChart Live\TickerChart.exe"
if not defined TICKCHART_EXE if exist "%ProgramFiles%\UniTicker\TickerChart.exe" set "TICKCHART_EXE=%ProgramFiles%\UniTicker\TickerChart.exe"
if not defined TICKCHART_EXE if exist "%LOCALAPPDATA%\UniTicker\TickerChart.exe" set "TICKCHART_EXE=%LOCALAPPDATA%\UniTicker\TickerChart.exe"

if defined TICKCHART_EXE (
  start "" "%TICKCHART_EXE%"
) else if exist "%TICKCHART_LNK%" (
  start "" "%TICKCHART_LNK%"
) else (
  start "" "%TICKCHART_WEB%"
)

start "" "%RIZG_URL%"
endlocal
```

الملف يبحث أولاً عن تطبيق تكرتشارت المكتبي، ثم اختصار سطح المكتب، ثم تكرتشارت نت. بعد ذلك يفتح `https://rizg.vercel.app/`.
