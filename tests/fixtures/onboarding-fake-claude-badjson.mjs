#!/usr/bin/env node
// Fake claude CLI that exits 0 but prints output that is not JSON.
process.stdout.write("this is not json {\n");
