

https://nodejs.org/en/

Install Node.js for windows run https://nodejs.org/dist/v14.17.3/node-v14.17.3-x64.msi


Creaza folderul http-server pe hdd c:

unzip https://github.com/lrbastro/deceneu/blob/master/codNB.zip?raw=true in folderul http-server

Deschizi command prompt si rulezi npm install --global http-server si npm install http-server

c:\users\mytv> npm install --global http-server

c:\users\mytv> npm install http-server

si apoi rulezi cd / si cd http-server

c:\users\mytv> cd /

c:\> cd http-server

c:\http-server>cd NBmsx

c:\http-server\NBmsx> http-server --cors --log-ip
Starting up http-server, serving ./
Available on:
  http://10.0.0.01:8080
  http://127.0.0.1:8080




On the TV, use the Media Station X app if it’s available for your TV platform:

    Install and open Media Station X.
    Go to Settings → Start Parameter → Setup.
    Set the security lock for HTTPS, then enter lrbastro.github.io as the host.
    Set the start parameter to menu:https://lrbastro.github.io/deceneu/msx/menu.ro.json, then save and restart the app.

That’s the app’s setup flow for loading a menu hosted on GitHub Pages. GitHub You can also try opening your full 
msx.benzac.de/?start=menu:... link in the TV’s web browser, but the MSX app is the intended way to load it on a TV.

Try opening ***** https://lrbastro.github.io/deceneu/msx/data/index.html ***** link in the TV’s web browser

If the menu opens but selecting a channel doesn’t play, the stream itself may be unavailable or unsupported by that TV; loading the menu and successfully playing each M3U8 stream are separate steps.


