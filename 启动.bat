@echo off
rem Windows: double-click this file
chcp 65001 >nul
cd /d "%~dp0"
where py >nul 2>nul && (py -3 start.py) || (python start.py)
pause
