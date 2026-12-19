#!/bin/bash
# Runs while the image is built: start IRIS, compile, load, build, stop. Any error stops the build.
set -euo pipefail
export WEATHER_URL=off  # the weather source is not there yet; the running container asks it
iris start "$ISC_PACKAGE_INSTANCENAME" quietly
iris session "$ISC_PACKAGE_INSTANCENAME" -U %SYS <<'X' | tee /tmp/install.log
do ##class(Security.Users).UnExpireUserPasswords("*")
set $namespace = "SC"
set sc = $system.OBJ.LoadDir("/opt/lastcall/src", "ck-d", .errors, 1)
if 'sc do $system.Status.DisplayError(sc)
if sc set sc = ##class(LastCall.Setup).Install("/opt/lastcall", "/opt/lastcall/data")
write !, $select(sc: "LAST CALL INSTALLED", 1: "LAST CALL FAILED"), !
halt
X
iris stop "$ISC_PACKAGE_INSTANCENAME" quietly
grep -q "^LAST CALL INSTALLED" /tmp/install.log
# journals of the load are not needed in the image
rm -f "$ISC_PACKAGE_INSTALLDIR"/mgr/journal/2* "$ISC_PACKAGE_INSTALLDIR"/mgr/journal.log /tmp/install.log
