package main

import (
	"encoding/json"
	"strings"
	"testing"

	"ollitex/go/services/gitbridge/config"
	"ollitex/go/services/gitbridge/data"
	"ollitex/go/services/gitbridge/filestore"
	"ollitex/go/services/gitbridge/util"
)

func TestConfigureSnapshotURLsMakesAbsolutePushURLs(t *testing.T) {
	util.SetPostbackURL("")
	t.Cleanup(func() { util.SetPostbackURL("") })

	configureSnapshotURLs(&config.Config{
		APIBaseURL:  "http://overleaf:3000/api/v0/",
		PostbackURL: "http://git-bridge:8000/",
	})

	candidate := data.NewCandidateSnapshot(
		"project",
		1,
		filestore.NewRawDirectory(map[string]filestore.RawFile{
			"new.txt": filestore.NewRepositoryFile("new.txt", []byte("contents")),
		}),
		filestore.NewRawDirectory(map[string]filestore.RawFile{}),
	)
	body, err := candidate.JSONRepresentation("postback-key")
	if err != nil {
		t.Fatalf("JSONRepresentation: %v", err)
	}

	var payload struct {
		Files []struct {
			URL string `json:"url"`
		} `json:"files"`
		PostbackURL string `json:"postbackUrl"`
	}
	if err := json.Unmarshal([]byte(body), &payload); err != nil {
		t.Fatalf("invalid JSON: %v", err)
	}
	if want := "http://git-bridge:8000/api/project/postback-key/postback"; payload.PostbackURL != want {
		t.Fatalf("postbackUrl = %q, want %q", payload.PostbackURL, want)
	}
	if len(payload.Files) != 1 || !strings.HasPrefix(payload.Files[0].URL, "http://git-bridge:8000/api/project/") {
		t.Fatalf("changed-file URL is not absolute: %+v", payload.Files)
	}
}
