-- Create these two tables once. Use your real ID in place of 5025241039, the same way you did before.
-- (You can drop the old test tables 5025241039_rooms and 5025241039_msgs; the game no longer uses them.)

CREATE TABLE `5025241039_snm_rooms` (
  code        VARCHAR(8) PRIMARY KEY,
  host_token  CHAR(32)   NOT NULL,
  updated_at  INT        NOT NULL
);

CREATE TABLE `5025241039_snm_msgs` (
  id         BIGINT AUTO_INCREMENT PRIMARY KEY,
  room       VARCHAR(8)  NOT NULL,
  to_id      VARCHAR(16) NOT NULL,
  from_id    VARCHAR(16) NOT NULL,
  body       TEXT        NOT NULL,
  created_at INT         NOT NULL,
  INDEX idx_poll (room, to_id, id),
  INDEX idx_created (created_at)
);
