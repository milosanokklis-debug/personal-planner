#!/usr/bin/env node
// Fake claude CLI that fails: exits 1 with an error on stderr.
process.stderr.write("boom\n");
process.exit(1);
