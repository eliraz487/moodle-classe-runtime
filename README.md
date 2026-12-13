# classe-automation

Public, independently packaged source snapshot for the Moodle Course Automation skill.

Run npm ci and npm run build separately inside server/ and client/. Install Chromium in server/ with npx playwright install chromium. Start the server using the skill personal-account launcher on port 3002; client npm run dev uses port 5175. Database features are disabled by default.

Skill and personal-account setup: https://github.com/eliraz487/moodle-course-automation

No passwords, saved sessions, private course documents, production state or original Git history are included. Historical course/template IDs in source are examples, not authorized targets. Configure your own destination, examples and account before any write. Do not run historical QA/repair scripts with their defaults.

Keep Word server, Word client and Classe independent. This public copy is not the private production repository. SOURCE_SNAPSHOT.json records upstream provenance; PUBLIC_RUNTIME_MANIFEST.json records distributed files. The original operator handovers were deliberately excluded. No new license is assigned by this snapshot. Third-party content and dependency rights remain separate.
