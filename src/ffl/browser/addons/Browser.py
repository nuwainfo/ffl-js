#!/usr/bin/env python
# -*- coding: utf-8 -*-
# $Id$
#
# Copyright (c) 2026 Nuwa Information Co., Ltd, All Rights Reserved.
#
# Licensed under the Proprietary License,
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at our web site.
#
# See the License for the specific language governing permissions and
# limitations under the License.
#
# $Author$
# $Date$
# $Revision$

import asyncio
import json
import os
import struct

from bases.Kernel import getLogger
from bases.WebRTC import RTCSenderPeer

logger = getLogger(__name__)


class BrowserRTCBridge:
    PORT = 17461
    JSON_LIMIT = 256 * 1024
    BINARY_LIMIT = 512 * 1024

    @classmethod
    async def connect(cls, peerId, onEvent, onDisconnect):
        token = os.environ['FFL_RTC_BRIDGE_TOKEN']

        # The guest reaches its browser host through vsock.
        process = await asyncio.create_subprocess_exec(
            '/usr/bin/kwbox', 'vsock', 'connect', str(cls.PORT), '2',
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE
        )

        bridge = cls(process, onEvent, onDisconnect)
        try:
            await bridge.request('hello', {'token': token, 'peerId': peerId}, timeout=5)
        except BaseException:
            await bridge.close()
            raise

        return bridge

    def __init__(self, process, onEvent, onDisconnect):
        self.process = process
        self.onEvent = onEvent
        self.onDisconnect = onDisconnect
        self.lock = asyncio.Lock()
        self.requestId = 0
        self.pending = None

        self.readerTask = asyncio.create_task(self._readResponses())

    async def _readResponses(self):
        reader = self.process.stdout

        try:
            while True:
                length, kind = struct.unpack('!IB', await reader.readexactly(5))
                if kind != 1 or not 1 < length <= self.JSON_LIMIT + 1:
                    raise ValueError('Invalid browser bridge response frame')

                message = json.loads((await reader.readexactly(length - 1)).decode('utf-8'))
                if message['v'] != 1:
                    raise ValueError('Unsupported browser bridge version')

                if message['type'] == 'event':
                    self.onEvent(message['event'], message['data'])
                    continue

                if (message['type'] != 'res' or message['id'] != self.requestId
                        or self.pending is None or self.pending.done()):
                    raise ValueError('Unexpected browser bridge response')

                if message['ok']:
                    self.pending.set_result(message['result'])
                else:
                    self.pending.set_exception(ConnectionError(message['error']['code']))

        except (Exception, asyncio.CancelledError) as error:
            logger.debug('Browser RTC bridge reader ended: %s', error)
            if self.pending is not None and not self.pending.done():
                self.pending.set_exception(ConnectionError('Browser RTC bridge disconnected'))

            if not isinstance(error, asyncio.CancelledError):
                self.process.stdin.close()
        finally:
            self.onDisconnect()

    async def request(self, operation, args=None, *, binary=None, timeout=15):
        async with self.lock:
            if self.readerTask.done():
                raise ConnectionError('Browser RTC bridge disconnected')

            self.requestId += 1
            if binary is None:
                kind = 1
                payload = json.dumps(dict(v=1, type='req', id=self.requestId, op=operation,
                                          args=args or {})).encode()
                if len(payload) > self.JSON_LIMIT:
                    raise ValueError('RTC control message too large')
            else:
                if len(binary) > self.BINARY_LIMIT:
                    raise ValueError('RTC binary message too large')

                kind = 2
                payload = struct.pack('!Q', self.requestId) + binary

            self.pending = asyncio.get_running_loop().create_future()
            try:
                async with asyncio.timeout(timeout):
                    self.process.stdin.write(struct.pack('!IB', len(payload) + 1, kind) + payload)
                    await self.process.stdin.drain()
                    return await self.pending
            except BaseException:
                self.process.stdin.close()
                raise
            finally:
                self.pending = None

    async def close(self):
        self.process.stdin.close()
        self.readerTask.cancel()
        await asyncio.gather(self.readerTask, return_exceptions=True)

        try:
            await asyncio.wait_for(self.process.wait(), 1)
        except asyncio.TimeoutError:
            try:
                self.process.kill()
            except ProcessLookupError as error:
                logger.debug('Browser RTC bridge process already exited: %s', error)
            await self.process.wait()


class BrowserRTCPeer(RTCSenderPeer):
    openTimeout = 30
    candidateLimit = 256
    requiresCompletionAck = True
    progressLabel = 'WebRTC'

    @classmethod
    async def connect(cls, peerId, iceServers, candidates, browserHint):
        peer = cls(candidates)
        peer.bridge = await BrowserRTCBridge.connect(peerId, peer._handleEvent, peer._disconnect)

        try:
            servers = [{key: getattr(server, key) for key in ('urls', 'username', 'credential')
                        if getattr(server, key, None)} for server in iceServers]

            await peer.bridge.request('pc.create', {'iceServers': servers})
            await peer.bridge.request('dc.create', {'label': 'filetransfer', 'ordered': True})
        except BaseException:
            await peer.close()
            raise

        return peer

    def __init__(self, candidates):
        super().__init__()
        self.candidates = candidates
        self.messageHandler = None
        self.readyState = 'connecting'
        self.connectionState = 'new'
        self.cancelled = False

    @property
    def stopped(self):
        return self.cancelled or self.readyState == 'closed'

    def cancelPreview(self):
        self.cancelled = True

    def replyHeartbeat(self):
        """The browser host replies on the DataChannel."""

    def onMessage(self, callback):
        self.messageHandler = callback

    def _disconnect(self):
        self.connectionState = 'closed'
        self.readyState = 'closed'

    def _handleEvent(self, name, data):
        if name == 'icecandidate':
            if len(self.candidates) >= self.candidateLimit:
                raise ValueError('Too many pending browser ICE candidates')

            self.candidates.append(data or {'candidate': 'end-of-candidates'})
        elif name == 'connectionstatechange':
            self.connectionState = data

            if data in ('closed', 'failed'):
                self.readyState = 'closed'
        elif name == 'dc.open':
            self.readyState = 'open'
        elif name == 'dc.close':
            self.readyState = 'closed'
        elif name == 'dc.message':
            self.messageHandler(data)

    async def offer(self):
        return await self.bridge.request('pc.offer')

    async def setRemoteDescription(self, desc):
        await self.bridge.request('pc.answer', {'sdp': desc.sdp, 'type': desc.type})

    async def addRemoteCandidate(self, data):
        candidate = {key: data.get(key) for key in ('candidate', 'sdpMid', 'sdpMLineIndex')}
        candidate['candidate'] = self.formatBrowserIceCandidate(candidate['candidate'])
        await self.bridge.request('pc.candidate', candidate)

    async def drain(self, sentBytes):
        await self.bridge.request('dc.drain')

    async def sendMessage(self, message):
        await self.bridge.request('dc.text', {'text': message})

    async def sendChunk(self, chunk, sentBytes):
        await self.bridge.request(None, binary=chunk)

    async def close(self):
        await self.bridge.close()
