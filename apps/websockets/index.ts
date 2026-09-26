import {WebSocketServer} from "ws";

const server = new WebSocketServer({ port: 3002});


const ROOMS: any = {

}

server.on("connection", (socket) =>{
    socket.on("message", (data)=> {
        const parsedData = JSON.parse(data);

        if(parsedData.type === "join"){
            const boardId = parsedData.data.boardId;
            if(!ROOMS[boardId]){
                ROOMS[boardId] = [];
            }
            const newUserId = Math.random();
            ROOMS[boardId].push({userId: newUserId, socket: socket});

            for (let i = 0; i < ROOMS[boardId].length; i++){
                const user = ROOMS[boardId][i];
                user.socket.send(JSON.stringify)({
                    type:"join",
                    userId: newUserId
                })
            }

            socket.send(JSON.stringify)({
                type:"initial_state",
                users: ROOMS[boardId].filter(x => x.id != newUserId).map(u => u.id)
            })
        }
    })

    socket.on("close", () =>{
        Object.entries(ROOMS).map(([roomId, users])=>{
            const userExists = users.find(u => u.socket == socket)
            if(userExists){
                users = users.filter(x => x.socket == socket);
                users.forEach(({socket}) => socket.send(JSON.stringify ({
                    type: "leave",
                    userId: userExists.id   
                })))
            }
        })
    })
})

console.log("ws server started on port 3002");