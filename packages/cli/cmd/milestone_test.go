package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestMonkkoBinaryRuns(t *testing.T) {
	bin := filepath.Join(t.TempDir(), "monkko")

	build := exec.Command("go", "build", "-o", bin, ".")
	build.Env = os.Environ()
	if output, err := build.CombinedOutput(); err != nil {
		t.Fatalf("go build: %v\n%s", err, output)
	}

	cmd := exec.Command(bin, "--help")
	output, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("monkko --help: %v\n%s", err, output)
	}

	help := string(output)
	for _, want := range []string{"monkko", "generate", "init"} {
		if !strings.Contains(help, want) {
			t.Fatalf("help output missing %q:\n%s", want, help)
		}
	}
}
