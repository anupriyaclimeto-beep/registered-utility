@echo off
title CPCB EPR Utility Box
echo ==============================================
echo Starting CPCB EPR Registered Entities Utility...
echo ==============================================
cd /d "%~dp0"
set "ELECTRON_RUN_AS_NODE="
call .\node_modules\.bin\electron.cmd .
