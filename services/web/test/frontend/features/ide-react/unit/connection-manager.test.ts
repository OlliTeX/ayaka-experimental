import { expect } from 'chai'
import sinon from 'sinon'
import { ConnectionManager } from '@/features/ide-react/connection/connection-manager'
import SocketIoShim, { SocketIOMock } from '@/ide/connection/SocketIoShim'

describe('ConnectionManager', function () {
  let clock: sinon.SinonFakeTimers
  let socket: SocketIOMock
  let connectionManager: ConnectionManager

  beforeEach(function () {
    clock = sinon.useFakeTimers()
    window.io = {}
    socket = new SocketIOMock()
    sinon.stub(SocketIoShim as any, 'connect').returns(socket as any)
    connectionManager = new ConnectionManager({ historyClientId: 'client-1' })
  })

  afterEach(function () {
    sinon.restore()
    clock.restore()
    delete window.io
  })

  it('sends the editor session id in the socket handshake', function () {
    const options = (SocketIoShim.connect as sinon.SinonStub).firstCall.args[1]

    expect(options.query).to.contain('historyClientId=client-1')
  })

  it('uses a no-op socket when socket.io is unavailable', function () {
    ;(SocketIoShim.connect as sinon.SinonStub).resetHistory()
    delete window.io

    const manager = new ConnectionManager({ historyClientId: 'client-1' })

    expect(SocketIoShim.connect).not.to.have.been.called
    expect(manager.socket.socket.connected).to.equal(false)
    expect(manager.state.error).to.equal('io-not-loaded')
  })

  it('forgets that real-time waits for async compiles once disconnected', function () {
    socket.emitToClient('joinProjectResponse', {
      protocolVersion: 1,
      publicId: 'public-id',
      supportsAsyncCompile: true,
    })
    expect(connectionManager.socket.supportsAsyncCompile).to.equal(true)

    // the next real-time pod may not wait for them
    socket.emitToClient('disconnect')
    expect(connectionManager.socket.supportsAsyncCompile).to.equal(false)
  })
})
