export interface RoomSocket {
  readonly readyState: number
  send(data: string): void
  close(code?: number, reason?: string): void
  on(event: 'close', listener: () => void): unknown
  on(event: 'message', listener: (data: { toString(): string }) => void): unknown
}
