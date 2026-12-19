export class RoomBusyError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "RoomBusyError"
  }
}
