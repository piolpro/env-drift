package main

import "os"

func main() {
	os.Getenv("USED_GO")
	os.LookupEnv("GO_LOOKUP")
	os.Getenv(`GO_RAW`)
	os.Getenv(name)
	os.Setenv("GO_WRITE", "value")
	// os.Getenv("GO_COMMENT")
	/* os.LookupEnv("GO_BLOCK") */
	os.Getenv("IGNORED_GO") // env-drift-ignore
}
