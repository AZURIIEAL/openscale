/** One Kafka topic's shape, for the admin snapshot panel -- see
 * control-plane/internal/streaming.TopicInfo. */
export interface KafkaTopic {
  name: string;
  partitions: number;
  messageCount: number;
}

/** Unlike every other screen in this app, Streaming is inherently
 * WebSocket-lifecycle-dependent -- this is shown as a connection-status
 * indicator on the screen itself. */
export type ConnectionStatus = 'connecting' | 'live' | 'disconnected';

/** One frame of a project topic's live tail -- mirrors
 * control-plane/internal/streaming.TailFrame. A message's value is whatever
 * JSON the producer sent (a row object for stream_dataset). */
export type TailFrame =
  | { type: 'message'; offset: number; value: unknown }
  | { type: 'window'; count: number; messagesPerSecond: number };
