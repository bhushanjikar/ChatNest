@echo off
cd /d "%~dp0"
echo Open http://localhost:5500 in your browser (Ctrl+C to stop)
python -m http.server 5500
