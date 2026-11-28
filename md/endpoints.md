# FlowBoard API Endpoints Specification

Extracted directly from the whiteboard architecture plan:

---

## 1. Authentication
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/signup` | Register a new user |
| `POST` | `/signin` | Login / authenticate user (generate JWT/session) |

---

## 2. Organizations & Team Management
| Method | Endpoint | Request Body / Details | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/organization` | `{ name, description? }` | Create a new organization *(spelled `organizaxtion` on board)* |
| `GET` | `/organizations` | — | Fetch all organizations user belongs to *(spelled `orgnaizations` on board)* |
| `DELETE` | `/organization` | `{ orgId }` or `/organization/:id` | Delete an organization |
| `POST` | `/invite` | `{ email: "harkirat@gmail.com", orgId: 1 }` | Send invitation email to join organization |
| `POST` | `/accept` | `{ orgId: 1 }` | Accept organization invite |
| `DELETE` | `/membership` | `{ userId: 1, orgId: 2 }` | Remove user from organization |

---

## 3. Boards
| Method | Endpoint | Request Body / Details | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/boards` | Query: `?orgId=...` | Get all boards for an organization |
| `POST` | `/board` | `{ title, orgId }` | Create a new board (with default sections) |
| `PUT` | `/board` | `{ boardId, title }` | Update board details |
| `DELETE` | `/board` | `{ boardId }` or `/board/:id` | Delete a board |

---

## 4. Sections (Kanban Columns)
| Method | Endpoint | Request Body / Details | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/sections` | Query: `?boardId=...` | Get all sections/columns for a board |
| `POST` | `/section` | `{ title, boardId }` | Create a new section/column |
| `PUT` | `/section` | `{ sectionId, title }` | Update section title / order |
| `DELETE` | `/section` | `{ sectionId }` | Delete a section |

---

## 5. Issues (Tasks / Cards)
| Method | Endpoint | Request Body / Details | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/issues` | Query: `?boardId=...` or `?sectionId=...` | List issues |
| `GET` | `/issue/:issueId` | Param: `issueId` | Get single issue details |
| `POST` | `/issue` | `{ title, description?, boardId, sectionId }` | Create a new task/card |
| `PUT` | `/issue` | `{ issueId, title?, description? }` | Update issue content |
| `PUT` | `/issue/move` | `{ issueId, toSectionId, newPosition? }` | Drag-and-drop: move card to another section |
| `DELETE` | `/issue/:issueId` | Param: `issueId` | Delete a task/card |

---

## 6. Comments (Future Model)
| Method | Endpoint | Request Body / Details | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/comment` | `{ issueId, content }` | Add a comment to an issue |
| `PUT` | `/comment` | `{ commentId, content }` | Edit a comment |
| `DELETE` | `/comment` | `{ commentId }` | Delete a comment |

> [!NOTE]
> The `Comment` model is planned in these endpoints (`POST DELETE PUT /comment`), but is not yet in `schema.prisma`. It will be added in an upcoming schema migration.

---

## Raw Whiteboard Transcription (Original Order)
```text
POST /signup
POST /signin
POST /organizaxtion
GET /boards
POST /board
DELETE /board
DELETE /organization
POST /invite  {email: "harkirat@gmail.com", orgId: 1} -- email
POST /accept  {orgId: 1}
PUT POST /section
POST /issue
GET /sections
GET /issues
GET /issue/:issueId
DELETE /issue/:issueId
DELETE /section
DELETE /membership -- {userId: 1, orgId: 2}
PUT /board
PUT /issue
POST DELETE PUT /comment
PUT /issue/move
GET /orgnaizations
```
