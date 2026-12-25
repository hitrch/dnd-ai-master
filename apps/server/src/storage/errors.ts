export class RoomBusyError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "RoomBusyError"
  }
}

export class GameAlreadyStartedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "GameAlreadyStartedError"
  }
}
