import {
  collection,
  doc,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  where,
} from 'firebase/firestore';

import {
  JOIN_REQUEST_STATUS,
  JOIN_REQUEST_TYPE,
  PARTICIPANT_ROLE,
  PARTICIPANT_STATUS,
} from '@/constants/table';
import { validateHost, validatePendingRequest, validateRequestType, assignJoinCoordinate } from '@/domain/tableLifecycle';
import { db } from '@/services/firebase/firebase';

function getRequestedAtMillis(
  joinRequest,
) {
  const requestedAt =
    joinRequest.requestedAt;

  if (
    requestedAt
    && typeof requestedAt.toMillis
      === 'function'
  ) {
    return requestedAt.toMillis();
  }

  return 0;
}

function subscribeToOwnJoinRequest({
  tableCode,
  uid,
  onJoinRequestChanged,
  onError,
}) {
  const joinRequestReference = doc(
    db,
    'tables',
    tableCode,
    'joinRequests',
    uid,
  );

  return onSnapshot(
    joinRequestReference,
    (snapshot) => {
      if (!snapshot.exists()) {
        onJoinRequestChanged(null);
        return;
      }

      onJoinRequestChanged({
        id: snapshot.id,
        ...snapshot.data(),
      });
    },
    onError,
  );
}

function subscribeToPendingJoinRequests({
  tableCode,
  onJoinRequestsChanged,
  onError,
}) {
  const joinRequestsReference =
    collection(
      db,
      'tables',
      tableCode,
      'joinRequests',
    );

  const pendingJoinRequestsQuery =
    query(
      joinRequestsReference,
      where(
        'status',
        '==',
        JOIN_REQUEST_STATUS.PENDING,
      ),
    );

  return onSnapshot(
    pendingJoinRequestsQuery,
    (snapshot) => {
      const pendingJoinRequests =
        snapshot.docs
          .map(
            (
              joinRequestDocument,
            ) => ({
              id:
                joinRequestDocument.id,
              ...joinRequestDocument.data(),
            }),
          )
          .sort(
            (
              firstJoinRequest,
              secondJoinRequest,
            ) =>
              getRequestedAtMillis(
                firstJoinRequest,
              )
              - getRequestedAtMillis(
                secondJoinRequest,
              ),
          );

      onJoinRequestsChanged(
        pendingJoinRequests,
      );
    },
    onError,
  );
}

async function rejectJoinRequest({
  tableCode,
  hostUid,
  requestUid,
}) {
  if (
    !tableCode
    || !hostUid
    || !requestUid
  ) {
    throw new Error(
      'Faltan datos para rechazar la solicitud.',
    );
  }

  const tableReference = doc(
    db,
    'tables',
    tableCode,
  );

  const hostParticipantReference =
    doc(
      db,
      'tables',
      tableCode,
      'participants',
      hostUid,
    );

  const joinRequestReference =
    doc(
      db,
      'tables',
      tableCode,
      'joinRequests',
      requestUid,
    );

  await runTransaction(
    db,
    async (transaction) => {
      const [
        tableSnapshot,
        hostParticipantSnapshot,
        joinRequestSnapshot,
      ] = await Promise.all([
        transaction.get(
          tableReference,
        ),
        transaction.get(
          hostParticipantReference,
        ),
        transaction.get(
          joinRequestReference,
        ),
      ]);

      if (!tableSnapshot.exists()) {
        throw new Error(
          'La mesa no existe.',
        );
      }

      if (
        !hostParticipantSnapshot.exists()
      ) {
        throw new Error(
          'No encontramos la participación del anfitrión.',
        );
      }

      if (
        !joinRequestSnapshot.exists()
      ) {
        throw new Error(
          'La solicitud ya no existe.',
        );
      }

      validateHost({
        tableData:
          tableSnapshot.data(),
        hostParticipantData:
          hostParticipantSnapshot.data(),
        hostUid,
      });

      const joinRequestData =
        joinRequestSnapshot.data();

      validatePendingRequest({ joinRequestData, requestUid });

      transaction.update(
        joinRequestReference,
        {
          status:
            JOIN_REQUEST_STATUS.REJECTED,
          resolvedAt:
            serverTimestamp(),
          resolvedBy: hostUid,
        },
      );
    },
  );
}

async function approveJoinRequest({
  tableCode,
  hostUid,
  requestUid,
}) {
  if (
    !tableCode
    || !hostUid
    || !requestUid
  ) {
    throw new Error(
      'Faltan datos para aprobar la solicitud.',
    );
  }

  const tableReference = doc(
    db,
    'tables',
    tableCode,
  );

  const hostParticipantReference =
    doc(
      db,
      'tables',
      tableCode,
      'participants',
      hostUid,
    );

  const joinRequestReference = doc(
    db,
    'tables',
    tableCode,
    'joinRequests',
    requestUid,
  );

  const participantReference = doc(
    db,
    'tables',
    tableCode,
    'participants',
    requestUid,
  );

  const playerReference = doc(
    db,
    'tables',
    tableCode,
    'players',
    requestUid,
  );

  const gameStateReference = doc(
    db,
    'tables',
    tableCode,
    'game',
    'state',
  );

  await runTransaction(
    db,
    async (transaction) => {
      const [
        tableSnapshot,
        hostParticipantSnapshot,
        joinRequestSnapshot,
        playerSnapshot,
        gameStateSnapshot,
      ] = await Promise.all([
        transaction.get(
          tableReference,
        ),
        transaction.get(
          hostParticipantReference,
        ),
        transaction.get(
          joinRequestReference,
        ),
        transaction.get(
          playerReference,
        ),
        transaction.get(
          gameStateReference,
        ),
      ]);

      if (!tableSnapshot.exists()) {
        throw new Error(
          'La mesa no existe.',
        );
      }

      if (
        !hostParticipantSnapshot.exists()
      ) {
        throw new Error(
          'No encontramos la participación del anfitrión.',
        );
      }

      if (
        !joinRequestSnapshot.exists()
      ) {
        throw new Error(
          'La solicitud ya no existe.',
        );
      }

      if (
        !gameStateSnapshot.exists()
      ) {
        throw new Error(
          'No encontramos el estado de la partida.',
        );
      }

      validateHost({
        tableData:
          tableSnapshot.data(),
        hostParticipantData:
          hostParticipantSnapshot.data(),
        hostUid,
      });

      const joinRequestData =
        joinRequestSnapshot.data();

      validatePendingRequest({ joinRequestData, requestUid });

      const requestType = validateRequestType({
        joinRequestData,
        playerData: playerSnapshot.exists() ? playerSnapshot.data() : null,
      });

      const gameStateData =
        gameStateSnapshot.data();

      const { assignedCoordinate, remainingAvailableCoordinates } =
        assignJoinCoordinate(gameStateData);

      if (
        requestType
        === JOIN_REQUEST_TYPE.JOIN
      ) {
        const joinedAt =
          serverTimestamp();

        transaction.set(
          participantReference,
          {
            uid: requestUid,
            nickname:
              joinRequestData.nickname,
            role:
              PARTICIPANT_ROLE.PLAYER,
            status:
              PARTICIPANT_STATUS.ACTIVE,
            currentCoordinate:
              assignedCoordinate,
            failedCoordinates: [],
            joinedAt,
          },
        );

        transaction.set(
          playerReference,
          {
            uid: requestUid,
            nickname:
              joinRequestData.nickname,
            role:
              PARTICIPANT_ROLE.PLAYER,
            status:
              PARTICIPANT_STATUS.ACTIVE,
            joinedAt,
          },
        );
      } else {
        transaction.update(
          participantReference,
          {
            nickname:
              joinRequestData.nickname,
            status:
              PARTICIPANT_STATUS.ACTIVE,
            currentCoordinate:
              assignedCoordinate,
          },
        );

        transaction.update(
          playerReference,
          {
            nickname:
              joinRequestData.nickname,
            status:
              PARTICIPANT_STATUS.ACTIVE,
          },
        );
      }

      transaction.update(
        gameStateReference,
        {
          availableCoordinates:
            remainingAvailableCoordinates,
        },
      );

      transaction.update(
        joinRequestReference,
        {
          status:
            JOIN_REQUEST_STATUS.APPROVED,
          resolvedAt:
            serverTimestamp(),
          resolvedBy: hostUid,
        },
      );
    },
  );
}

export {
  approveJoinRequest,
  rejectJoinRequest,
  subscribeToOwnJoinRequest,
  subscribeToPendingJoinRequests,
};