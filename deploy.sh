#!/bin/bash
git add .
git commit -m "Implement multi-profession providers, mobile CSS, tests, bug fixes"
git push origin main
vercel deploy --prod