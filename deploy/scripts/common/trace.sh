#!/usr/bin/env bash

# Runs a command with shell tracing off, so secrets it handles never reach
# the trace. Tracing returns to the state it had before.
with_trace_off() {
    local was_on=false rc=0
    case "$-" in *x*) was_on=true; set +x ;; esac
    "$@" || rc=$?
    if [ "$was_on" = "true" ]; then set -x; fi
    return "$rc"
}
