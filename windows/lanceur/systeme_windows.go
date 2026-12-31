package main

import (
	"os"
	"path/filepath"
	"syscall"
	"unsafe"
)

// Edge d'abord : il est sur tous les Windows 10 et 11.
func browsers() (out []string) {
	for _, rel := range []string{`Microsoft\Edge\Application\msedge.exe`, `Google\Chrome\Application\chrome.exe`} {
		for _, v := range []string{"ProgramFiles(x86)", "ProgramFiles", "ProgramW6432", "LOCALAPPDATA"} {
			if d := os.Getenv(v); d != "" {
				out = append(out, filepath.Join(d, rel))
			}
		}
	}
	return out
}

func extra() []string { return nil }

func tell(text string) {
	t, _ := syscall.UTF16PtrFromString(text)
	c, _ := syscall.UTF16PtrFromString("DriftLab")
	const iconWarning = 0x30
	_, _, _ = syscall.NewLazyDLL("user32.dll").NewProc("MessageBoxW").Call(0, uintptr(unsafe.Pointer(t)), uintptr(unsafe.Pointer(c)), iconWarning)
}
