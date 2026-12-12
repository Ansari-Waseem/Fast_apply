Remember: LangGraph manages agent workflows, LangChain connects AI models, and config.json manages your application's settings.

Log in
Sign up for free
ok for nowlets explain me bout all dependiecs in one line only [ "dependencies": {
    "@langchain/core": "^0.3.0",
    "@langchain/groq": "^0.1.0",
    "@langchain/langgraph": "^0.2.0",
    "dotenv": "^16.4.7",
    "googleapis": "^144.0.0",
    "grammy": "^1.32.0",
    "mongodb": "^6.12.0",
    "node-cron": "^3.0.3",
    "pino": "^9.6.0",
    "zod": "^3.24.1"]

@langchain/core – Provides the core building blocks for creating AI applications and LLM integrations.

@langchain/groq – Connects LangChain with Groq's LLM models to generate AI responses.

@langchain/langgraph – Builds stateful AI agents and workflows with multiple steps and decision-making.

dotenv – Loads environment variables from a .env file into your Node.js application.

googleapis – Allows your application to interact with Google APIs like Gmail, Calendar, Drive, etc.

grammy – A framework for building Telegram bots using Node.js.

mongodb – Official MongoDB driver for connecting and performing database operations.

node-cron – Schedules and executes tasks automatically at specified times or intervals.

pino – A fast, lightweight logger for recording application logs and errors.

zod – Validates data and ensures it follows a defined schema or structure.


Log in for personalized, step-by-step guidance.


Log in

Sign up for free
explain me about this code or file also in short ok .
[{
  "llm": {
    "provider": "groq",
    "model": "llama-3.3-70b-versatile",
    "fastModel": "llama-3.1-8b-instant",
    "dailyCallBudget": 150,
    "temperature": 0
  },
  "caps": {
    "dailyApplications": 10,
    "maxDiscoveryPerRun": 50,
    "maxRetries": 2
  },
  "matching": {
    "matchThreshold": 70,
    "borderlineRange": [55, 75],
    "preferredTitles": [],
    "preferredLocations": [],
    "remotePreference": "any",
    "recencyDays": 14,
    "blacklistedCompanies": []
  },
  "schedules": {
    "discoveryCron": "0 9,18 * * *",
    "gmailPollCron": "*/15 * * * *",
    "dailySummaryCron": "0 21 * * *"
  },
  "followUp": {
    "daysBeforeFollowUp": 7,
    "maxFollowUps": 2
  },
  "google": {
    "scopes": [
      "https://www.googleapis.com/auth/gmail.readonly",
      "https://www.googleapis.com/auth/gmail.compose",
      "https://www.googleapis.com/auth/drive.file",
      "https://www.googleapis.com/auth/calendar.readonly"
    ],
    "driveRootFolderName": "Job Applications"
  },
  "careerPages": []
}
]

This is your configuration file (config.json). It controls how your AI-powered job application automation system behaves without changing the main code.

llm – Configures the Groq AI provider, models, daily API call limit (150), and temperature (0 = consistent responses).

caps – Sets system limits: maximum 10 applications daily, 50 jobs discovered per run, and 2 retries.

matching – Defines job-matching rules, including minimum match score (70), borderline scores (55–75), preferred titles/locations, remote preference, job recency (14 days), and blacklisted companies.

schedules – Defines automatic task timings using cron expressions: job discovery at 9 AM and 6 PM, Gmail checking every 15 minutes, and daily summary at 9 PM.

followUp – Sets automatic follow-up rules: wait 7 days and send a maximum of 2 follow-ups.

google – Defines Google API permissions for Gmail, Drive, and Calendar, plus the Google Drive folder name.

careerPages – Stores company career-page URLs from which the system can discover job openings (currently empty).