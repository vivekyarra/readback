package main

import (
	"bytes"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

type options struct {
	baseURL string
	crews   int
	workers int
	rounds  int
	timeout time.Duration
	concurr int
}

type crewResponse struct {
	CrewID    string `json:"crewId"`
	CrewToken string `json:"crewToken"`
	BriefID   string `json:"briefId"`
}

func main() {
	var opts options
	flag.StringVar(&opts.baseURL, "base", "http://localhost:8888", "Readback base URL")
	flag.IntVar(&opts.crews, "crews", 4, "crews to create")
	flag.IntVar(&opts.workers, "workers", 4, "worker-link probes per crew per round")
	flag.IntVar(&opts.rounds, "rounds", 1, "probe rounds per crew")
	flag.DurationVar(&opts.timeout, "timeout", 30*time.Second, "per-request timeout")
	flag.IntVar(&opts.concurr, "concurrency", 8, "maximum in-flight requests")
	flag.Parse()

	if opts.crews < 1 || opts.workers < 1 || opts.rounds < 1 {
		fmt.Fprintln(os.Stderr, "crews, workers and rounds must be positive")
		os.Exit(2)
	}
	if opts.concurr < 1 {
		opts.concurr = 1
	}

	client := &http.Client{Timeout: opts.timeout}
	var requests, failures atomic.Int64
	statusCounts := map[int]*atomic.Int64{}
	var statusMu sync.Mutex
	countStatus := func(status int) {
		statusMu.Lock()
		counter, ok := statusCounts[status]
		if !ok {
			counter = &atomic.Int64{}
			statusCounts[status] = counter
		}
		statusMu.Unlock()
		counter.Add(1)
	}

	sem := make(chan struct{}, opts.concurr)
	var wg sync.WaitGroup
	run := func(path, method string, body any, token string, expect func(int) bool) {
		wg.Add(1)
		sem <- struct{}{}
		go func() {
			defer wg.Done()
			defer func() { <-sem }()
			status, err := do(client, opts.baseURL, method, path, token, body)
			requests.Add(1)
			if err != nil {
				failures.Add(1)
				fmt.Fprintf(os.Stderr, "FAIL %s %s: %v\n", method, path, err)
				return
			}
			countStatus(status)
			if !expect(status) {
				failures.Add(1)
				fmt.Fprintf(os.Stderr, "FAIL %s %s: unexpected status %d\n", method, path, status)
			}
		}()
	}

	started := time.Now()
	fmt.Printf("stress target=%s crews=%d workers=%d rounds=%d concurrency=%d\n", opts.baseURL, opts.crews, opts.workers, opts.rounds, opts.concurr)

	for crewIndex := 0; crewIndex < opts.crews; crewIndex++ {
		crew, status, err := createCrew(client, opts.baseURL)
		requests.Add(1)
		countStatus(status)
		if err != nil {
			failures.Add(1)
			fmt.Fprintf(os.Stderr, "FAIL create crew %d: %v\n", crewIndex, err)
			continue
		}
		fmt.Printf("crew %d: %s\n", crewIndex, crew.CrewID)

		run("/api/health", http.MethodGet, nil, "", isStatus(200))
		run("/api/crews/"+crew.CrewID, http.MethodGet, nil, crew.CrewToken, isStatus(200))
		run("/api/briefs/"+crew.BriefID, http.MethodGet, nil, crew.CrewToken, isStatus(200))

		for round := 0; round < opts.rounds; round++ {
			for worker := 0; worker < opts.workers; worker++ {
				token := fakeWorkerToken(crewIndex, worker, round)
				run("/api/w/"+token, http.MethodGet, nil, "", isStatus(404))
			}
		}
	}

	wg.Wait()
	elapsed := time.Since(started)
	fmt.Printf("done requests=%d failures=%d elapsed=%s\n", requests.Load(), failures.Load(), elapsed.Round(time.Millisecond))
	statusMu.Lock()
	for status, counter := range statusCounts {
		fmt.Printf("status %d: %d\n", status, counter.Load())
	}
	statusMu.Unlock()

	if failures.Load() > 0 {
		os.Exit(1)
	}
}

func isStatus(want int) func(int) bool {
	return func(status int) bool { return status == want }
}

func createCrew(client *http.Client, baseURL string) (crewResponse, int, error) {
	var crew crewResponse
	url := strings.TrimRight(baseURL, "/") + "/api/crews"
	for attempt := 0; attempt < 3; attempt++ {
		req, err := http.NewRequest(http.MethodPost, url, bytes.NewReader([]byte("{}")))
		if err != nil {
			return crew, 0, err
		}
		req.Header.Set("accept", "application/json")
		req.Header.Set("content-type", "application/json")
		resp, err := client.Do(req)
		if err != nil {
			return crew, 0, err
		}
		body, readErr := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
		resp.Body.Close()
		if readErr != nil {
			return crew, resp.StatusCode, readErr
		}
		if resp.StatusCode == http.StatusTooManyRequests && attempt < 2 {
			fmt.Fprintln(os.Stderr, "crew create rate limited; waiting for the window to reset")
			time.Sleep(62 * time.Second)
			continue
		}
		if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusCreated {
			return crew, resp.StatusCode, fmt.Errorf("unexpected status %d", resp.StatusCode)
		}
		if err := json.Unmarshal(body, &crew); err != nil {
			return crew, resp.StatusCode, err
		}
		if crew.CrewID == "" || crew.CrewToken == "" || crew.BriefID == "" {
			return crew, resp.StatusCode, fmt.Errorf("crew response missing ids")
		}
		return crew, resp.StatusCode, nil
	}
	return crew, http.StatusTooManyRequests, fmt.Errorf("unexpected status %d", http.StatusTooManyRequests)
}

func do(client *http.Client, baseURL, method, path, token string, body any) (int, error) {
	var reader io.Reader
	if body != nil {
		payload, err := json.Marshal(body)
		if err != nil {
			return 0, err
		}
		reader = bytes.NewReader(payload)
	}
	req, err := http.NewRequest(method, strings.TrimRight(baseURL, "/")+path, reader)
	if err != nil {
		return 0, err
	}
	req.Header.Set("accept", "application/json")
	if body != nil {
		req.Header.Set("content-type", "application/json")
	}
	if token != "" {
		req.Header.Set("x-crew-token", token)
	}
	resp, err := client.Do(req)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, resp.Body)
	return resp.StatusCode, nil
}

func fakeWorkerToken(crew, worker, round int) string {
	token := fmt.Sprintf("stress-%d-%d-%d", crew, worker, round)
	for len(token) < 24 {
		token += "x"
	}
	return token
}
