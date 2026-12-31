//go:build !windows

package main

import (
	"log"
	"os"
	"strings"
)

// Hors de Windows, ce programme ne sert qu'à vérifier le lanceur : le navigateur et ses options viennent de l'environnement.
func browsers() []string { return []string{os.Getenv("DRIFTLAB_NAVIGATEUR")} }
func extra() []string    { return strings.Fields(os.Getenv("DRIFTLAB_OPTIONS")) }
func tell(text string)   { log.Println("message :", text); println(text) }
