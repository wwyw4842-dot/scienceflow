<?php

return [

    /*
    |--------------------------------------------------------------------------
    | Third Party Services
    |--------------------------------------------------------------------------
    */

    'deepseek' => [
        // 大模型问答（Bot 聊天接入）。密钥只放本机 .env，严禁入库。
        'key' => env('DEEPSEEK_API_KEY', ''),
        'url' => env('DEEPSEEK_BASE_URL', 'https://api.deepseek.com'),
        'model' => env('DEEPSEEK_MODEL', 'deepseek-chat'),
        // 部分内网/自建中转站用自签名证书，需在 .env 显式写 DEEPSEEK_VERIFY_SSL=false 才关闭校验
        'verify' => filter_var(env('DEEPSEEK_VERIFY_SSL', true), FILTER_VALIDATE_BOOLEAN),
    ],

];
