// Package streaming lists a project's Kafka topics and tails one live for
// the Streaming screen (the worker's stream_dataset job fills them). This
// is the only package that imports segmentio/kafka-go, same isolation
// convention as internal/redis for go-redis and internal/docker for the
// Docker SDK.
package streaming

// TopicInfo describes one Kafka topic's shape -- enough for an admin
// snapshot panel, not a full topic-config dump.
type TopicInfo struct {
	Name         string `json:"name"`
	Partitions   int    `json:"partitions"`
	MessageCount int64  `json:"messageCount"`
}
