"""连课题组服务器：登录、领 key、传文件、收发消息。不连也能用，什么都不少，只是只有自己这台电脑。

client.py   跟服务器说话，接口约定在 services/README.md
link.py     在后台一直同步：自己的往上送，别人的取下来
"""
from .client import Client, Down, Said
from .link import Link

__all__ = ["Client", "Down", "Link", "Said"]
