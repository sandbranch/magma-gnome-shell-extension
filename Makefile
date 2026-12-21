# Magma - build, install, and try from a checkout.
#
# extension/ is what gets packed: `gnome-extensions pack` puts metadata.json at
# the root of the bundle, which is what extensions.gnome.org requires.

UUID      := magma@sandbranch.github.io
SOURCE    := extension
BUILD     := build
BUNDLE    := $(BUILD)/$(UUID).shell-extension.zip
SCHEMA    := schemas/org.gnome.shell.extensions.magma.gschema.xml
SOURCES   := $(shell find $(SOURCE) -type f -not -name '*.compiled')

.PHONY: all pack install uninstall check clean

all: pack

pack: $(BUNDLE)

$(BUNDLE): $(SOURCES)
	mkdir -p $(BUILD)
	find $(SOURCE) -name 'gschemas.compiled' -delete
	gnome-extensions pack $(SOURCE) --schema=$(SCHEMA) --extra-source=renderer \
		--out-dir=$(BUILD) --force

install: pack
	gnome-extensions install $(BUNDLE) --force
	@echo 'On Wayland, log out and back in: the shell caches extension modules.'

uninstall:
	gnome-extensions uninstall $(UUID) || true

# Runs in a headless nested shell; screenshots go to OUT (default /tmp).
check:
	tools/try-shell tools/checks/spike.sh
	MAGMA_WITH_DING=1 tools/try-shell tools/checks/spike.sh
	MAGMA_WITH_DING=1 MAGMA_WITH_PLATTER=1 tools/try-shell tools/checks/platter.sh
	tools/try-shell tools/checks/mic-indicator.sh
	tools/try-shell tools/checks/styles.sh
	tools/try-shell tools/checks/prefs.sh
	tools/try-shell tools/checks/position.sh
	tools/try-shell tools/checks/directions.sh
	tools/try-shell tools/checks/silence.sh

clean:
	rm -rf $(BUILD)
	rm -f $(SOURCE)/schemas/gschemas.compiled
